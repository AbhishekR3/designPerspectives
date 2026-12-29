/**
 * Import routes (COD-02): scan the code, the intake, check and bring in an import file as a draft, the BMO
 * handoff, the per-item review of an import draft, the ignore list and finalizing a level. The logic lives in
 * `src/import` and `src/assistant`; these routes parse the request, pick the role-checked action (auth.ts) and answer.
 * The state is kept under `<project>/architecture/import/`.
 *
 * The review routes work on the draft the request selects (`X-DP-Model: draft:<id>`), so an engineer can
 * review only their own drafts. Item keys hold a ":" (`object:foo`, `relationship:a--b`); the item route takes
 * the rest of the path as the key.
 *
 * The guided interview (COD-17), always about main, whatever version the request shows:
 *
 *   GET  /api/import/interview           open    InterviewResponse: the sections, pages and cards, made from what is stored
 *   PUT  /api/import/interview/answers   import  InterviewSave -> InterviewSaveResult; an answer that would loosen what may be
 *                                                opened needs `import.final` too
 *   POST /api/import/interview/build     import  {section} -> InterviewBuildResult; it makes a draft and accepts what people
 *                                                answered, so it needs `draft.create` and `draft.edit` as well. 409 while the
 *                                                section's last draft is open
 *   GET  /api/import/interview/files     open    card: dp's suggestions and the files for the card's key code
 *   GET  /api/import/interview/search    open    card, q: code search for the same field
 *
 * The last two take a card, never a path: where they may look is what the plan says of that card, so no request widens it. They
 * read through the same gate as code search, and a file it closes is left out of every answer and every count, as if it were
 * not there. No GET writes anything.
 *
 * The Import page's own prompt (Wave 15b): `POST /api/import/handoff` takes `chat: true`, for a chat app that cannot open files. `POST
 * /api/import/handoff/result` takes `into: "cards"`: the answer goes onto the interview's cards as BMO's suggestions, no draft is made,
 * and an ImportCardsResult says what came of it (bmoCards.ts). Both need `import` and nothing more, as before. dp keeps one prompt, and
 * an answer is checked against it: `for: {task, level?, container?}` says which part the person is looking at, and a 409 names the part
 * of the last prompt when that is another one. Without it nothing is compared.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Context, Hono } from "hono";
import { gitUserName } from "../../core/git.js";
import {
  answerOfAnother,
  parseAnswerFor,
  parseHandoffRequest,
  partWords,
  pasteExpected,
  readHandoffDescription,
  readRequest,
  samePart,
  writeImportHandoff,
  checkHandoffResult,
  type HandoffTask,
} from "../../assistant/importTasks.js";
import { readManifest } from "../../assistant/handoffBackend.js";
import type { CodeGate, CodeSource } from "../../core/codeFiles.js";
import { cleanRel } from "../../core/codeFiles.js";
import { noCodeToSearch, pathsOf, searchCode, searchQuery } from "../../core/codeSearch.js";
import { ownFolderTest, withoutOwnFolders } from "../../core/codeView.js";
import { KEY_CODE_HINTS_MAX, keyCodeHints } from "../../core/keyCode.js";
import { withRealpathMemo } from "../../core/util.js";
import { projectCodeGate, searchGate } from "../../assistant/fileGate.js";
import { checkPaste, pasteProblemBack, type PasteExpected } from "../../assistant/pasteCheck.js";
import { PROMPT_VERSION } from "../../assistant/prompts.js";
import { requireLlmOn } from "../../assistant/settings.js";
import { pasteBackText } from "../../assistant/tasks.js";
import { LEVELS, readEvidence, type Level } from "../../import/scan.js";
import { checkImport, missingContainers } from "../../import/checks.js";
import { ImportRejected, importToDraft } from "../../import/importer.js";
import { intakeErrorText, intakeLoosened, intakeSecrets, parseIntake, readIntake, writeIntake } from "../../import/intake.js";
import {
  buildOverview,
  changeIgnore,
  FinalizeRefused,
  giveBackAnswers,
  interviewResponse,
  InterviewRefused,
  loadInterview,
  lowConfidenceByLevel,
  reopenCards,
  saveInterview,
  scanProject,
  setLevelFinal,
} from "../../import/importStatus.js";
import { buildInterviewDraft, InterviewBuildRefused } from "../../import/interviewBuild.js";
import { readInterview } from "../../import/interviewState.js";
import { standingOf } from "../../import/interviewFamilies.js";
import { TEXTS } from "../../import/interviewTexts.js";
import { openOnly } from "../../import/openOnly.js";
import { parseImportFile } from "../../import/schema.js";
import { acceptAll, isImportDraft, lowConfidence, readReview, setDecision, setFeedback, verifyAgain } from "../../import/review.js";
import { readState, snapshotModel } from "../../import/analysis.js";
import { ModelError } from "../../core/modelEdits.js";
import { DEMO_DIR } from "../../core/project.js";
import type {
  AcceptAllResult,
  BmoRunFailure,
  CodeSearchResult,
  FieldError,
  ImportCardsResult,
  ImportDraftResult,
  ImportExample,
  ImportFile,
  ImportReviewResponse,
  InterviewBuildResult,
  InterviewField,
  InterviewFilesAnswer,
  InterviewResponse,
  InterviewSaveResult,
  KeyCodeHint,
  ReviewActionResult,
  ReviewDecision,
  ReviewState,
} from "../../shared/types.js";
import { decide } from "../auth.js";
import { canOpenHere } from "../openLocal.js";
import { body, HttpError, needStr, objBody, optStr, type Ctx } from "../routeContext.js";
import { intoCards, needCards, needCardsTask, putOnCards } from "./bmoCards.js";

const ITEM_ACTIONS = ["verify", "accept", "reject", "pending", "feedback"] as const;
const DECISION_OF: Record<string, ReviewDecision> = { accept: "accepted", reject: "rejected", pending: "pending" };
/** How many files `GET /api/import/interview/files` lists (the rest is counted). */
const INTERVIEW_FILES_MAX = 500;

type KeyCodeField = Extract<InterviewField, { kind: "keyCode" }>;

/** The interview cards these review items come from, each once. */
const cardsOf = (review: ReviewState, keys: readonly string[]): string[] => [...new Set(keys.flatMap((k) => review.items[k]?.cards ?? []))].sort();

export function registerImport(app: Hono, ctx: Ctx): void {
  const { project, drafts, disk } = ctx;

  /** The draft the request selects (X-DP-Model: draft:<id>). */
  const draftOf = (): string => {
    const { ref } = ctx.sel();
    if (!ref.startsWith("draft:")) throw new HttpError(422, "Select an import draft first (header X-DP-Model: draft:<id>).");
    const id = ctx.draftId(ref);
    drafts.info(id); // 404 for an unknown draft
    return id;
  };
  /** Who a decision is recorded for: the signed-in user, else the git user name. */
  const by = (c: Context): string | null => ctx.who(c).user?.name ?? gitUserName(project.dir);
  const author = (c: Context): string | undefined => ctx.who(c).user?.name;
  const now = (): string => new Date(ctx.now()).toISOString();
  /** The import page's overview. The BMO settings it asks about are the hub's in a hub. */
  const overview = () => buildOverview(project, drafts, { creds: ctx.credentials, root: ctx.credentials.root });

  /** 422 with the problems as a list as well as the sentence. */
  const refuse = (c: Context, detail: string, extra: Record<string, unknown>) => c.json({ detail, ...extra }, 422);
  const rejected = (c: Context, e: ImportRejected, extra: Record<string, unknown> = {}) => refuse(c, e.message, { errors: e.errors, warnings: e.warnings, ...extra });

  const containerWarnings = (file: ImportFile): FieldError[] => {
    const scanned = readEvidence(project.root);
    if (!scanned) return [];
    // Without what the intake closed since the scan: a closed folder is not named here either.
    const evidence = openOnly(scanned, readIntake(project.root).intake);
    const existing = snapshotModel(project.workspace)
      .elements.filter((e) => e.kind === "container")
      .map((e) => ({ id: e.id, name: e.name, codePaths: e.codePaths }));
    return missingContainers(file, evidence, { ignore: readState(project.root).ignore, existing });
  };

  /** A draft title nobody uses yet: `base`, then `base (2)`, ... */
  const freeTitle = (base: string): string => {
    const taken = new Set(drafts.list().map((d) => d.title));
    for (let n = 1; ; n++) {
      const t = n === 1 ? base : `${base} (${n})`;
      if (!taken.has(t)) return t;
    }
  };

  /**
   * Make the draft from a parsed import file; `title` null: a free default. `from`: the file is the answer to a handoff of this
   * task. It is then handled as the answer of a direct run (`makeImportDraft` in runTask.ts): the draft says that BMO made it,
   * whatever the answer says of itself, and suggested labels replace the ones that are there (COD-02).
   */
  const makeDraft = (c: Context, given: ImportFile, title: string | null, description: string, sourceText?: string, from?: { task: HandoffTask }): ImportDraftResult => {
    project.reloadIfChanged();
    const file: ImportFile = from ? { ...given, source: { kind: "bmo", backend: "handoff" } } : given;
    const extra = containerWarnings(file);
    // In one lock with the title, so that another dp process does not take it meanwhile.
    const r = drafts.saving(() =>
      importToDraft(drafts, file, {
        title: title?.trim() || freeTitle(`Import ${file.level === "all" ? "(all levels)" : file.level.toUpperCase()}`),
        description,
        author: author(c),
        ...(sourceText ? { sourceText } : {}),
        ...(from?.task === "suggest-labels" ? { replaceDescriptions: true } : {}),
      }),
    );
    return { draftId: r.draftId, report: r.report, warnings: [...r.warnings, ...extra], checklistAdded: r.checklistAdded };
  };

  /** The code folder without the project's own folders: what the checks and the interview read, on main. */
  const code = (): CodeSource => withoutOwnFolders(project, disk);
  /** The file gate for the key code of an import file, or null when the gate cannot be made (the check then says so). */
  const importGate = (): CodeGate | null => {
    const g = projectCodeGate(project, disk);
    return "gate" in g ? g.gate : null;
  };

  // ---------------------------------------------------------------- the page

  app.get("/api/import", (c) => c.json(overview()));

  /** The demo's ready-to-paste import file, offered only when it passes the check against this project's model (so: a project made from the demo). */
  app.get("/api/import/example", (c) => {
    const file = path.join(DEMO_DIR, "import-example.json");
    if (!fs.existsSync(file)) return c.json({ available: false, text: "" } satisfies ImportExample);
    const text = fs.readFileSync(file, "utf-8");
    const { file: parsed } = parseImportFile(text);
    if (!parsed) return c.json({ available: false, text: "" } satisfies ImportExample);
    project.reloadIfChanged();
    const available = checkImport(parsed, project, code(), importGate()).errors.length === 0;
    return c.json({ available, text: available ? text : "" } satisfies ImportExample);
  });

  app.post("/api/import/scan", (c) => {
    scanProject(project, drafts, disk, ownFolderTest(project, disk));
    return c.json(overview());
  });

  app.put("/api/import/intake", async (c) => {
    const b = await body(c);
    const { intake: next, errors } = parseIntake(b);
    if (errors.length) return refuse(c, `The intake is not valid: ${intakeErrorText(errors)}`, { errors });
    const stored = readIntake(project.root);
    // The file is committed. The guided import refuses the same text in the same words.
    const secrets = intakeSecrets(next, stored.intake);
    if (secrets.length) return refuse(c, `The intake is not saved: ${intakeErrorText(secrets)}`, { errors: secrets });
    // What the scan and BMO must not open, and how much they read, is loosened only with `import.final`; anyone who may edit the intake can tighten it.
    const loosened = intakeLoosened(stored.intake, next);
    const mayLoosen = decide("import.final", ctx.who(c), "main", null) === null;
    // One with problems is read only in part (nothing of it when it is no JSON), so what it closes is not known. One that cannot be
    // read at all is never written over, by anyone (`writeIntake`).
    if (stored.errors.length && !mayLoosen) {
      throw new HttpError(
        403,
        `The stored intake has problems, so dp cannot tell whether this loosens what the scan and BMO may open: ${intakeErrorText(stored.errors)}. Fix architecture/import/intake.json, or ask someone who holds \`import.final\` to save the intake.`,
      );
    }
    if (loosened.length && !mayLoosen) {
      throw new HttpError(
        403,
        `Loosening what the scan and BMO may open needs \`import.final\`: ${loosened.join("; ")}. You can add to those lists and lower the limits; ask someone who holds it for the rest.`,
      );
    }
    writeIntake(project.root, b);
    return c.json(overview());
  });

  // ---------------------------------------------------------------- the guided interview (COD-17)

  /**
   * The plan as it is now. `X-DP-Model` can name a draft: then only that one was read again, and the plan is about main. `bmo: false`:
   * without what BMO suggests and found.
   */
  const interview = (o?: { bmo: false }) => {
    project.reloadIfChanged();
    return loadInterview(project, drafts, o);
  };

  app.get("/api/import/interview", (c) => c.json(interviewResponse(interview()) satisfies InterviewResponse));

  app.put("/api/import/interview/answers", async (c) => {
    const b = await objBody(c);
    project.reloadIfChanged();
    try {
      const mayLoosen = decide("import.final", ctx.who(c), "main", null) === null;
      return c.json(saveInterview(project, drafts, b, { who: by(c), now: now(), mayLoosen, ...(canOpenHere(ctx.opener, c) && { home: os.homedir() }) }) satisfies InterviewSaveResult);
    } catch (e) {
      if (e instanceof InterviewRefused) return c.json({ detail: e.message, errors: e.errors }, e.status);
      throw e;
    }
  });

  app.post("/api/import/interview/build", async (c) => {
    // `import` is the route's rule (auth.ts). The build also makes a draft and records accepts in its review, which is what
    // a person does in a draft of their own.
    const who = ctx.who(c);
    const why = decide("draft.create", who, "main") ?? decide("draft.edit", who, "main", who.user?.name ?? null);
    if (why) throw new HttpError(403, why);
    const b = await objBody(c);
    const extra = Object.keys(b).find((k) => k !== "section");
    // The key is named only when it can be a field someone tried: any other text of a body is not repeated.
    if (extra !== undefined) throw new HttpError(422, `${/^\w{1,30}$/.test(extra) ? `"${extra}"` : "What was sent"} is not part of a build: send "section" only.`);
    const section = needStr(b, "section");
    const signedIn = author(c);
    project.reloadIfChanged();
    try {
      return c.json(buildInterviewDraft(project, drafts, code(), { section, by: by(c), now: now(), ...(signedIn === undefined ? {} : { author: signedIn }) }) satisfies InterviewBuildResult);
    } catch (e) {
      if (e instanceof InterviewBuildRefused) return c.json({ ...e.body, detail: e.message }, e.status);
      if (e instanceof ImportRejected) return rejected(c, e);
      throw e;
    }
  });

  /**
   * The key code field of the card a request names, with the code and the gate to look through. 404 for a card that is not in
   * the plan and for one that asks for no files (a card in the model has no fields any more).
   */
  const keyCodeCard = (c: Context): { card: string; field: KeyCodeField; source: CodeSource; gate: CodeGate; mains: Map<string, string> } => {
    const id = c.req.query("card") ?? "";
    // Only dp's own cards ask for files. What only BMO found shows its files and asks for none, so what BMO said is not worked out here.
    const { plan, inputs } = interview({ bmo: false });
    if (!plan) throw new HttpError(404, TEXTS.noScan);
    const card = plan.sections.flatMap((s) => s.cards).find((x) => x.id === id);
    if (!card) throw new HttpError(404, TEXTS.noSuchCard);
    const field = [...card.fields, ...card.choices.flatMap((ch) => ch.fields ?? [])].find((f): f is KeyCodeField => f.kind === "keyCode");
    if (!field) throw new HttpError(404, "This question does not ask for files.");
    const source = code();
    const gate = searchGate({ project, view: { code: source } });
    if ("problem" in gate) throw new HttpError(422, `The code cannot be searched: ${gate.problem}`);
    // "Where does a run start": the main file of a package, with the package.json that names it.
    const mains = new Map<string, string>();
    if (standingOf(id)?.key === "start")
      for (const f of inputs?.open.facts ?? []) {
        const main = f.kind === "package-entry" ? /(?:^|; )main=([^;]+)/.exec(f.detail ?? "")?.[1] : undefined;
        if (main) mains.set(path.posix.join(path.posix.dirname(f.path), main), f.path);
      }
    return { card: id, field, source, gate, mains };
  };

  app.get("/api/import/interview/files", (c) => {
    const { card, field, source, gate, mains } = keyCodeCard(c);
    // One memo for both, so the disk is asked once for the real path of each file.
    const answer = withRealpathMemo((): InterviewFilesAnswer => {
      const { hints, cut } = keyCodeHints(source, gate, { name: field.name, codePaths: field.paths, keyCode: [] });
      const listed = source.hasRoot ? pathsOf(source, { id: card, paths: field.paths }).paths : [];
      // A name `cleanRel` would change is judged by the gate as another file (readGated in codeSearch.ts), and no answer could name it.
      const open = listed.filter((p) => cleanRel(p) === p && gate.allows(p));
      const first = open.filter((p) => mains.has(p)).map((p): KeyCodeHint => ({ path: p, signal: "entry", why: `Named as the main file in ${mains.get(p)!}.` }));
      return {
        hints: [...first, ...hints.filter((h) => !mains.has(h.path))].slice(0, KEY_CODE_HINTS_MAX),
        cut,
        files: open.slice(0, INTERVIEW_FILES_MAX),
        more: Math.max(0, open.length - INTERVIEW_FILES_MAX),
      };
    });
    return c.json(answer);
  });

  app.get("/api/import/interview/search", (c) => {
    const { card, field, source, gate } = keyCodeCard(c);
    const q = searchQuery(c.req.query("q") ?? "");
    if (!field.paths.length) throw new HttpError(422, noCodeToSearch(field.name));
    return c.json(searchCode(source, gate, q, { scope: { id: card, paths: field.paths } }) satisfies CodeSearchResult);
  });

  // ---------------------------------------------------------------- an import file

  /** Check only; never creates anything. */
  app.post("/api/import/check", async (c) => {
    const b = await objBody(c);
    const { file, errors } = parseImportFile(needStr(b, "text"));
    if (!file) return c.json({ errors, warnings: [] });
    project.reloadIfChanged();
    const check = checkImport(file, project, code(), importGate());
    return c.json({ errors: check.errors, warnings: [...check.warnings, ...containerWarnings(file)] });
  });

  app.post("/api/import/file", async (c) => {
    const b = await objBody(c);
    const { file, errors } = parseImportFile(needStr(b, "text"));
    if (!file) return refuse(c, `The import file was refused: ${errors.length} problem${errors.length === 1 ? "" : "s"}.`, { errors, warnings: [] });
    try {
      return c.json(makeDraft(c, file, optStr(b, "title"), optStr(b, "description") ?? ""));
    } catch (e) {
      if (e instanceof ImportRejected) return rejected(c, e);
      throw e;
    }
  });

  // ---------------------------------------------------------------- the handoff (BMO's prompt for the person's own coding agent)

  // "Use an LLM" off (COD-10): refused before any prompt is built or any file written. The settings are the hub's in a hub.
  app.post("/api/import/handoff", async (c) => {
    const req = parseHandoffRequest(await objBody(c));
    // The settings also give the context window typed for the handoff (Wave 14a): a prompt over it is refused, and nothing is written.
    const settings = requireLlmOn(ctx.credentials.root);
    return c.json(writeImportHandoff(project, drafts, disk, req, settings));
  });

  app.post("/api/import/handoff/result", async (c) => {
    const b = await objBody(c);
    const cards = intoCards(b);
    const here = b.for === undefined ? null : parseAnswerFor(b.for);
    const asked = readRequest(project.root);
    // dp keeps one prompt. Checked against another part than the one it was written for, a right answer is refused, or lands there.
    if (here && asked && !samePart(here, asked)) {
      project.reloadIfChanged();
      const last = `The last prompt dp wrote was for ${partWords(asked, project.workspace)}.`;
      if (b.text !== undefined && b.text !== null) throw new HttpError(409, `${last} Press “Write the prompt” here, then paste this answer again.`);
      // Writing one here removes the file of the person's agent, which is that part's answer.
      throw new HttpError(409, `${last} Add its answer there. Then press “Write the prompt” here, and give the new prompt to your agent.`);
    }
    if (cards && asked) {
      needCardsTask(asked.task);
      needCards(ctx);
    }
    const text = b.text === undefined || b.text === null ? undefined : needStr(b, "text");
    let json = text;
    let notes: string[] = [];
    if (text !== undefined) {
      // Only who may run BMO has the button that asks for a level in parts.
      const expected: PasteExpected = decide("bmo.run", ctx.who(c), "main") === null ? pasteExpected(asked) : { output: "import-file" };
      const pc = checkPaste(text, expected);
      if (!pc.ok)
        return refuse(c, pc.message, {
          errors: [{ pointer: "", message: pc.message }],
          pasteBack: pasteProblemBack(asked?.task ?? "import-level", PROMPT_VERSION, pc.message),
          problem: pc.problem,
          ...(pc.problem === "cut-off" && expected.parts ? { split: true } : {}),
        } satisfies Omit<BmoRunFailure, "detail">);
      json = pc.json;
      notes = pc.notes;
      // Right, but for another part: the agent that wrote it has nothing to correct.
      project.reloadIfChanged();
      const other = here && asked && answerOfAnother(json, asked, project.workspace);
      if (other) throw new HttpError(409, `This answer is for ${partWords(other, project.workspace)}, not for ${partWords(asked, project.workspace)}. Paste it in that part instead.`);
    }
    const { task, request, result } = checkHandoffResult(project, drafts, disk, json);
    if (!result.ok) return refuse(c, `The result was refused: ${result.errors.length} problem${result.errors.length === 1 ? "" : "s"}.`, { errors: result.errors, pasteBack: result.pasteBack });
    if (result.output !== "import-file") throw new ModelError("This handoff does not make an import file.");
    if (cards) {
      needCardsTask(task);
      const { level, container } = request;
      const run = { task, ...(level ? { level } : {}), ...(container ? { container } : {}), template: readManifest(project.root)?.template ?? "", backend: "handoff", model: null };
      // dp sent nothing here, so it let no value through either.
      return c.json({ cards: putOnCards(ctx, c, run, result.file, result.warnings), ...(notes.length ? { pasteNotes: notes } : {}) } satisfies ImportCardsResult);
    }
    try {
      const said = task === "describe-to-model" ? readHandoffDescription(project.root) : undefined;
      const made = makeDraft(c, result.file, optStr(b, "title"), optStr(b, "description") ?? "", said, { task });
      return c.json(notes.length ? { ...made, pasteNotes: notes } : made);
    } catch (e) {
      if (e instanceof ImportRejected) return rejected(c, e, { pasteBack: pasteBackText(task, e.errors) });
      throw e;
    }
  });

  // ---------------------------------------------------------------- review of an import draft

  const reviewOf = (id: string) => {
    let review: ReturnType<typeof readReview> = null;
    try {
      review = readReview(drafts.main.dir, id);
    } catch (e) {
      if (!isImportDraft(drafts.main.dir, id)) throw e;
    }
    if (!review) {
      if (isImportDraft(drafts.main.dir, id))
        throw new HttpError(422, 'The review of this draft is missing or cannot be read. Use "Check again" to make it again from the import file; every item will be waiting.');
      throw new HttpError(404, "This draft is not an import draft: it has no review.");
    }
    return review;
  };

  const reviewItems = (id: string): ReviewState["items"] => {
    try {
      return readReview(drafts.main.dir, id)?.items ?? {};
    } catch {
      return {}; // setDecision says what is wrong with the review
    }
  };

  /** Rejecting an item of an interview's draft writes interview.json, so an unreadable one refuses the rejection before anything changes. */
  const needOpenInterview = (items: ReviewState["items"]): void => {
    if (!Object.values(items).some((i) => i.cards?.length)) return;
    const { problem } = readInterview(project.root);
    if (problem) throw new HttpError(422, problem);
  };

  app.get("/api/import/review", (c) => {
    const review = reviewOf(draftOf());
    const keys = lowConfidence(review);
    return c.json({ review, lowConfidenceKeys: keys, lowConfidence: keys.length } satisfies ImportReviewResponse);
  });

  app.post("/api/import/review/items/:key{.+}", async (c) => {
    const key = c.req.param("key");
    const b = await objBody(c);
    const action = needStr(b, "action");
    if (!(ITEM_ACTIONS as readonly string[]).includes(action)) throw new HttpError(422, `"action" must be one of ${ITEM_ACTIONS.join(", ")}.`);
    const id = draftOf();
    if (action === "verify") return c.json({ review: verifyAgain(drafts, id, key), reverted: [], alsoRejected: [] } satisfies ReviewActionResult);
    if (action === "feedback") return c.json({ review: setFeedback(drafts, id, key, optStr(b, "text") ?? ""), reverted: [], alsoRejected: [] } satisfies ReviewActionResult);
    const decision = DECISION_OF[action]!;
    const before = reviewItems(id);
    if (decision === "rejected") needOpenInterview(before);
    const r = setDecision(drafts, id, key, decision, by(c));
    if (decision === "rejected") {
      // Whoever rejects, with `import` or without: otherwise the next build of the interview would bring the item back, accepted.
      const cards = cardsOf(r.review, [key, ...r.alsoRejected]);
      if (cards.length) reopenCards(project, cards, by(c), now());
    } else if (before[key]?.decision === "rejected") {
      // One answer can be behind several items. While one of them is rejected, so is the answer.
      const still = new Set(Object.values(r.review.items).flatMap((i) => (i.decision === "rejected" ? (i.cards ?? []) : [])));
      const cards = cardsOf(r.review, [key]).filter((card) => !still.has(card));
      if (cards.length) giveBackAnswers(project, cards);
    }
    return c.json({ review: r.review, reverted: r.reverted, alsoRejected: r.alsoRejected } satisfies ReviewActionResult);
  });

  app.post("/api/import/review/verify", (c) => c.json({ review: verifyAgain(drafts, draftOf(), null) }));

  app.post("/api/import/review/accept-all", (c) => {
    const r = acceptAll(drafts, draftOf(), by(c));
    return c.json({ review: r.review, accepted: r.accepted, skipped: r.skipped } satisfies AcceptAllResult);
  });

  app.post("/api/import/review/feedback", async (c) => {
    const b = await objBody(c);
    return c.json({ review: setFeedback(drafts, draftOf(), null, needStr(b, "text")) });
  });

  // ---------------------------------------------------------------- ignore list and levels (architects)

  app.post("/api/import/ignore", async (c) => {
    const b = await objBody(c);
    if (b.remove !== undefined && typeof b.remove !== "boolean") throw new HttpError(422, '"remove" must be true or false.');
    changeIgnore(project, needStr(b, "path"), b.remove === true);
    return c.json(overview());
  });

  app.post("/api/import/levels/:level", async (c) => {
    const level = c.req.param("level") as Level;
    if (!LEVELS.includes(level)) throw new HttpError(422, `A level is one of ${LEVELS.join(", ")}.`);
    const b = await objBody(c);
    if (typeof b.final !== "boolean") throw new HttpError(422, '"final" is required and must be true or false.');
    try {
      setLevelFinal(project, drafts, level, b.final);
    } catch (e) {
      if (e instanceof FinalizeRefused) return refuse(c, e.message, { unmet: e.unmet, lowConfidence: lowConfidenceByLevel(drafts)[level] ?? 0 });
      throw e;
    }
    return c.json(overview());
  });
}
