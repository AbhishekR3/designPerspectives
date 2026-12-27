/**
 * Help, search and context routes (Wave 2b, COD-10). GET only; each is computed from the model, the docs and the arguments: no backend is
 * ever called, no file is written, and they work with "Use an LLM" off and with no BMO settings. A person who may open the project may use them.
 *
 *   GET /api/help/search?q=[&limit=]       the best sections of dp's own docs, each with a plain-text excerpt and its text, cut at
 *                                          HELP_TEXT_MAX characters (corpus only; needs no project, so a hub answers it too)
 *   GET /api/find?q=                       ranked results over the version shown (X-DP-Model): names, descriptions, notes, sticky notes,
 *                                          decisions, comments, the project's roles, the reference notes (the project's and the hub's) and the docs;
 *                                          `files`: pieces of the code folder and attached files that have the words (Wave 14b, retrieval/)
 *   GET /api/context?target=[&for=explain|review|code][&code=1][&format=json]
 *                                          the context pack of an object or diagram without the system text: Markdown, or JSON
 *   GET /api/bmo/command?line=             a chat line run as a fixed command (find, help, show, notes, decisions about; a leading
 *                                          `/` is allowed) or, if it is not a command, as `find` (searchedInstead: true)
 *
 * A person whose role has a "Cannot see" list gets all of it from the version as they see it (Wave 19, sight.ts). What stays: words, in the
 * reference notes, in comments and in the docs of files that are open to them, whatever they name.
 *
 * `q` and `target` are at most 500 characters; `line` at most BMO_ASK_LIMITS.questionChars (4000), the chat's own limit.
 */

import type { Context, Hono } from "hono";
import { BmoError } from "../../assistant/backend.js";
import { findAll, findQueryOf, resolveTarget, runLine, type CommandContext } from "../../assistant/commands.js";
import { contextOf, CONTEXT_FOR, digestsForContext, type ContextFor } from "../../assistant/contextText.js";
import { searchGate } from "../../assistant/fileGate.js";
import { loadCorpus, searchHelp, type HelpSection } from "../../assistant/help.js";
import { authorLookupOf } from "../../assistant/packComments.js";
import { attachedFilesOf, findInFiles, type FileSearch } from "../../assistant/retrieval/inFiles.js";
import { defaultSettings, readSettings } from "../../assistant/settings.js";
import { SightChanged, type BmoEnv } from "../../assistant/runTask.js";
import { shownKey, visibilityOf } from "../../assistant/sight.js";
import { REFS_UNREADABLE } from "../../core/attachmentRefs.js";
import { searchCode } from "../../core/codeSearch.js";
import { mergedList } from "../../core/reference.js";
import { rolesFor } from "../../core/roles.js";
import { tokenize } from "../../core/wordIndex.js";
import { boundedText, helpExcerpt } from "../../shared/helpText.js";
import { BMO_ASK_LIMITS, type BmoCommandResult, type ContextResponse, type FindFiles, type FindResponse, type HelpSearchResponse } from "../../shared/types.js";
import { actingAs } from "../auth.js";
import { HttpError, type Ctx } from "../routeContext.js";
import { filesOf } from "../seenFiles.js";

let corpus: HelpSection[] | null = null;
/** The help corpus, read once per process (the docs do not change while a server runs). */
export function helpCorpus(): HelpSection[] {
  return (corpus ??= loadCorpus());
}

/** The longest `q` or `target` (a search or a name). */
const QUERY_CHARS = 500;

/**
 * A required query parameter of at most `max` characters. A search or a name is short (QUERY_CHARS); a chat line sent to
 * /api/bmo/command may be as long as a question to the LLM (BMO_ASK_LIMITS.questionChars), since with no LLM every line the
 * chat accepts goes there and is searched.
 */
function queryOf(c: Context, name = "q", max = QUERY_CHARS): string {
  const q = c.req.query(name);
  if (q === undefined) throw new HttpError(422, `"${name}" is required.`);
  if (q.length > max) throw new HttpError(422, `"${name}" is longer than ${max} characters.`);
  return q;
}

/** `GET /api/help/search`: needs no project, so a hub registers it too. */
export function registerHelpSearch(app: Hono): void {
  app.get("/api/help/search", (c) => {
    const q = queryOf(c);
    const n = Number(c.req.query("limit") ?? 10);
    const limit = Number.isInteger(n) && n >= 1 && n <= 50 ? n : 10;
    const words = new Set(tokenize(q));
    const matches = (piece: string) => tokenize(piece).some((t) => words.has(t));
    const hits = searchHelp(helpCorpus(), q, limit).map(({ section: { id, file, heading, text }, score }) => ({
      id,
      file,
      heading,
      snippet: helpExcerpt(file, text, matches),
      score,
      ...boundedText(text),
    }));
    return c.json({ query: q, hits } satisfies HelpSearchResponse);
  });
}

export function registerHelp(app: Hono, ctx: Ctx, opts: { hub?: boolean } = {}): void {
  const { project, drafts, disk, sel } = ctx;
  if (!opts.hub) registerHelpSearch(app);

  const env = (): BmoEnv => {
    const s = sel();
    return {
      project,
      drafts,
      disk,
      view: { src: s.src, ref: s.ref, code: s.code },
      sight: s.sight,
      comments: ctx.comments.list(),
      authors: authorLookupOf(ctx.auth, ctx.projectId ?? null, project.root),
    };
  };
  /** The settings' size budget when the file reads, else the default: these routes must work with no BMO settings. */
  const budget = (): number => {
    try {
      return readSettings(ctx.credentials.root).passBudgetTokens;
    } catch {
      return defaultSettings().passBudgetTokens;
    }
  };
  const asHttp = <T>(f: () => T): T => {
    try {
      return f();
    } catch (e) {
      if (e instanceof BmoError) throw new HttpError(422, e.message);
      throw e;
    }
  };
  const commandContext = (): CommandContext => {
    const s = sel();
    return {
      workspace: s.src.workspace,
      decisions: s.src.decisions,
      comments: ctx.comments.list(),
      ...(s.sight ? { hidden: visibilityOf(s.src) } : {}),
      roles: rolesFor(project.root),
      corpus: helpCorpus(),
      reference: mergedList(ctx.reference, ctx.hubReference),
      show: (t) => asHttp(() => contextOf(env(), t, { passBudgetTokens: budget() }).markdown),
      // `where`: the code of the version shown, through BMO's file gate; nothing is built for an LLM and nothing is sent.
      search: (name) => {
        const gate = searchGate({ project, view: { code: s.code, src: s.src } });
        return "problem" in gate ? gate : searchCode(s.code, gate, name);
      },
    };
  };

  /**
   * What `find` finds in files (Wave 14b): the code of the version shown as the person sees it, through the gate of code search, and the
   * stored files that something they see refers to. A GET writes nothing: the index it makes stays in memory.
   */
  const inFiles = (c: Context, query: string): Promise<FindFiles> => {
    const s = sel();
    const seen = filesOf(ctx, c);
    const attached = (): FileSearch["attached"] => {
      try {
        return attachedFilesOf(s.src, ctx.refSources(), ctx.attachments, (hash) => !seen || seen.refers(hash));
      } catch {
        return { problem: REFS_UNREADABLE };
      }
    };
    return findInFiles(query, {
      place: project,
      source: s.code,
      gate: () => searchGate({ project, view: { code: s.code, src: s.src } }),
      attached: attached(),
      signal: c.req.raw.signal,
    });
  };

  app.get("/api/find", async (c) => {
    const q = queryOf(c);
    const files = await inFiles(c, q);
    return c.json({ query: q, hits: findAll(commandContext(), q), files } satisfies FindResponse);
  });

  /** What the person sees, asked again after something waited: 409 when it is something else by now. */
  const seesTheSame = (c: Context, from: BmoEnv): (() => void) => {
    const saw = shownKey(from.sight ?? null, from);
    return () => {
      const w = ctx.who(c);
      const now = ctx.auth.roleAndRule(w.user?.name, ctx.projectId ?? null, project.root);
      if (!now || shownKey(ctx.sightFor(w.user ? actingAs(w, now.role) : w), from) !== saw) throw new HttpError(409, new SightChanged("search").message);
    };
  };

  app.get("/api/context", async (c) => {
    const target = queryOf(c, "target");
    const f = c.req.query("for") ?? "explain";
    if (!(CONTEXT_FOR as readonly string[]).includes(f)) throw new HttpError(422, `"for" must be one of ${CONTEXT_FOR.join(", ")}.`);
    const format = c.req.query("format") ?? "markdown";
    if (format !== "markdown" && format !== "json") throw new HttpError(422, '"format" must be markdown or json.');
    const code = ["1", "true"].includes(c.req.query("code") ?? "");
    const { src } = sel();
    const r = resolveTarget(src.workspace, target, visibilityOf(src));
    if ("none" in r) throw new HttpError(404, `No element, relationship or diagram "${target}" (an ID, an exact name or a diagram key).`);
    if ("ambiguous" in r) throw new HttpError(422, `"${target}" matches more than one object. Say which, by its ID: ${r.ambiguous.map((t) => t.id).join(", ")}.`);
    const from = env();
    const again = seesTheSame(c, from);
    const digests = await digestsForContext(from, r.target, f as ContextFor, c.req.raw.signal);
    // Also when there is none: dp may have looked for a while.
    again();
    const out = asHttp(() => contextOf(env(), r.target, { for: f as ContextFor, code, passBudgetTokens: budget(), digests }));
    if (format === "json") return c.json(out.response satisfies ContextResponse);
    return c.body(out.markdown, 200, { "Content-Type": "text/markdown; charset=utf-8" });
  });

  app.get("/api/bmo/command", async (c) => {
    const line = queryOf(c, "line", BMO_ASK_LIMITS.questionChars);
    const query = findQueryOf(line);
    const files = query === null ? null : await inFiles(c, query);
    return c.json(runLine(line, { ...commandContext(), ...(files ? { files } : {}) }) satisfies BmoCommandResult);
  });
}
