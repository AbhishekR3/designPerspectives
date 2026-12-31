/**
 * **Export** in the app (PRO-18, Wave 38b): the read-only snapshot of `dp export html --single-file`, as a download.
 *
 *   POST /api/export        ExportAsk {version?, role?, with?, without?, date?}   ExportMade {hash, name, report}
 *   POST /api/export/file   ExportFileAsk {hash, allow}                           the page, as a download
 *
 * The person sees the report before they get the file, and gets exactly the file that was reported: the first route makes it and keeps it, and
 * the second gives it once, by the hash of its bytes, when every field that looks like a secret was named.
 *
 * - Both hand out the whole model, and the first keeps the computer busy for a while. So they answer only where dp serves one project to the
 *   computer it runs on (`canExportHere`), with a header that a page on another site cannot send, and only a person who sees the whole project
 *   (`whole` in readFilters.ts). They change nothing of the project, so `open` is enough, on a read-only server too. All of that is asked for
 *   each request, and in the first again after the making, which can take minutes.
 * - The page belongs to who made it: for anybody else it is not there. A page for a role goes as soon as that role is defined in another way,
 *   and one for no role as soon as a role has to be named.
 * - A tick is a person's word on a text that they looked at in the project. So a page with such texts goes as soon as anything that it is made of
 *   was changed, by whomever: the text in the file can be another one than the text that they saw. A page without one is given as it was reported.
 * - One export is made at a time: a second one is refused, but waits a moment for one that was told to end, as after Cancel. When the page that
 *   asked goes away, the making ends and nothing is kept.
 * - One page is kept: for 10 minutes, until it was downloaded, until the next one is made, and at the longest until dp ends. It is never kept
 *   in memory.
 * - How it is made is in export/exportRun.ts. What went wrong there can name folders of this computer and options of the command, so a person
 *   is told one of the sentences in `SAY`, and the rest goes to dp's log.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import type { Context, Hono } from "hono";
import { logError } from "../../core/logContext.js";
import { terminalSafe } from "../../core/util.js";
import { parseDate } from "../../export/exportHtml.js";
import { MAKE_MS, makePage, NotMade, roleNow, type ForRole, type MadePage, type NotMadeWhy, type PageAsk } from "../../export/exportRun.js";
import { MAX_ATTACHED_BYTES, MAX_PAGE_BYTES, sizeWords } from "../../export/limits.js";
import { isWithName, isWithoutName, NOT_AVAILABLE_YET } from "../../export/options.js";
import { isoDay } from "../../shared/decisionAlerts.js";
import { NEEDS_WHOLE } from "../../shared/hidingWords.js";
import { EXPORT_WITH, EXPORT_WITHOUT, type ExportFacts, type ExportMade } from "../../shared/types.js";
import { personOf } from "../auth.js";
import { canExportHere } from "../openLocal.js";
import { actingNow, HttpError, needStr, objBody, optStr, strList, type Ctx } from "../routeContext.js";
import { LOCAL_HEADER } from "./commit.js";

/** How long a page is kept for its download. */
export const KEEP_MS = 10 * 60_000;
/** After Cancel and "Make the page" the new request can be here before dp hears that the old one is gone: so long it waits to hear that. */
const HEAR_MS = 400;
/** And so long for an export that was told to end, whose process and folder go. */
const END_MS = 5000;
const MINUTES = (ms: number): string => `${ms / 60_000} minutes`;

const IN_HUB = "In a hub the app makes no export. On the computer that runs dP, `dp export html` makes one of this project.";
const NOT_FROM_HERE = "The app makes an export only in a browser on the computer that runs dP, while dp serve answers that computer alone. There, `dp export html` makes one too.";
const NEEDS_HEADER = `Making an export needs the header ${LOCAL_HEADER}: 1, which a page on another site cannot send.`;
const BUSY = "dP is making an export at the moment, and makes one at a time. Try again when that one is ready.";
const GONE = `This export is not there any more. dP keeps one for ${MINUTES(KEEP_MS)}, until it is downloaded or the next one is made. Make it again.`;
const ROLES_CHANGED = "What the roles of this project cannot see was changed after this export was made, so dP does not give it out any more. Make it again.";
const CHANGED_SINCE =
  "Something in the project was changed after this export was made. A text that you ticked as no secret can be another one by now, so dP does not give this file out. Make it again: the ticks of texts that did not change stay.";
const NOT_THE_SAME = "The file is not the one that was reported any more, so dP does not give it out. Make the export again.";

/** Why no export was made, for the person: no option of a command, no folder of this computer, nothing that dp did not write itself. */
const SAY: Readonly<Record<NotMadeWhy, readonly [status: number, text: string]>> = {
  "role-needed": [422, "Some role of this project, now or in the version you chose, cannot see everything. Choose the role that this export is for."],
  "role-unknown": [422, "This project has no such role. Choose another one."],
  "roles-pending": [
    422,
    "The roles of this project have a change that nobody accepted on this computer yet (architecture/roles.json), so it is not settled what each role cannot see. Someone who manages the roles accepts it on the Roles tab of People and permissions.",
  ],
  "roles-broken": [422, "The roles of this project cannot be read, so dP cannot tell what each role cannot see. The log of dP says what is wrong."],
  "commit-roles-broken": [422, "The roles in this version cannot be read, so dP cannot tell whether one of them could not see everything. Choose the role that this export is for."],
  "main-unreadable": [422, "What a role cannot see is worked out from the main model as it is now, and dP cannot read that. The log of dP says what is wrong."],
  "same-id": [422, "Two objects of the model share an ID, so dP cannot tell what a role does not see. `dp check` names them."],
  "attached-too-large": [422, `The attached files are too large together: an export holds at most ${sizeWords(MAX_ATTACHED_BYTES)} of them. Make it without them, or attach less.`],
  "page-too-large": [422, `This export is too large for one file, which holds at most ${sizeWords(MAX_PAGE_BYTES)}. Leave something out, or make a folder of it with \`dp export html\`.`],
  "no-model": [422, "This version has no model, so there is nothing to export."],
  "model-broken": [422, "dP cannot read the model, because one of its files is not valid. The log of dP says which one."],
  version: [422, "dP cannot read this version from git. Choose another one."],
  "no-room": [507, "There is not enough room on the disk of this computer to make the export."],
  changed: [409, "The model was changed while dP made the export, two times in a row. Try again when nobody is changing it."],
  timeout: [500, `The export was not ready after ${MINUTES(MAKE_MS)}, so dP ended it. \`dp export html\` has no such limit.`],
  cancelled: [409, "The export was ended before it was ready."],
  other: [500, "dP could not make the export. The log of dP says why."],
};
/** What the sentence says in full: nothing more to log. */
const SAID_IN_FULL: ReadonlySet<NotMadeWhy> = new Set(["role-needed", "role-unknown", "roles-pending", "attached-too-large", "page-too-large", "no-model", "changed", "timeout", "cancelled"]);

/** Refuse a request that did not come from this computer to a dp that serves one project to it alone. */
function needHere(ctx: Ctx, c: Context): void {
  if (ctx.projectId !== null) throw new HttpError(403, IN_HUB);
  if (!canExportHere(ctx, c)) throw new HttpError(403, NOT_FROM_HERE);
  if (c.req.header(LOCAL_HEADER) !== "1") throw new HttpError(403, NEEDS_HEADER);
}

/** Refuse a person who may not have the export any more: a sign-in, an account or a role can go while it is made. */
function needStill(ctx: Ctx, c: Context): void {
  const out = ctx.auth.signedOut(c);
  if (out) throw new HttpError(out.status, out.detail);
  const refused = ctx.auth.refusedThere(c, ctx.projectId, ctx.project.root);
  if (refused !== null) throw new HttpError(403, refused);
  if (ctx.sightFor(actingNow(ctx, c)) !== null) throw new HttpError(403, NEEDS_WHOLE);
}

function onlyFields(b: Record<string, unknown>, ...names: string[]): void {
  for (const k of Object.keys(b)) if (!names.includes(k)) throw new HttpError(422, `"${k}" is not a field of this request.`);
}

/** The names in the list `key` of a request, each once. */
function namesIn<T extends string>(b: Record<string, unknown>, key: string, valid: readonly T[], is: (name: string) => name is T): T[] {
  const names = strList(b[key] ?? [], `"${key}"`);
  if (!names.every(is)) throw new HttpError(422, `"${key}" can only have these names: ${valid.join(", ")}.`);
  return [...new Set(names)];
}

/** What a request asks for. */
function askOf(b: Record<string, unknown>): Omit<PageAsk, "root" | "codeRoot"> {
  onlyFields(b, "version", "role", "with", "without", "date");
  const version = optStr(b, "version") ?? "main";
  if (version.startsWith("draft:")) throw new HttpError(422, "A draft is never exported, because it is a proposal. Choose the main model or a version from git.");
  if (version !== "main" && !/^ref:./.test(version)) throw new HttpError(422, '"version" must be "main" or "ref:" and a git version.');
  const added = namesIn(b, "with", EXPORT_WITH, isWithName);
  const later = added.filter((n) => NOT_AVAILABLE_YET.includes(n));
  if (later.length) throw new HttpError(422, `An export cannot hold this yet: ${later.join(", ")}.`);
  const date = optStr(b, "date");
  try {
    parseDate(date);
  } catch {
    throw new HttpError(422, '"date" must be a day, such as 2026-12-17.');
  }
  return { version: version as PageAsk["version"], as: optStr(b, "role")?.trim() || null, with: added, without: namesIn(b, "without", EXPORT_WITHOUT, isWithoutName), date };
}

/** The answer to the person when the making failed. What is neither a `NotMade` nor such an answer already can name anything too, so it is "other". */
function said(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  const why = e instanceof NotMade ? e.why : "other";
  const detail = e instanceof NotMade ? e.message : e instanceof Error ? (e.stack ?? e.message) : String(e);
  if (!SAID_IN_FULL.has(why)) logError(`designPerspectives: an export was not made (${why}): ${terminalSafe(detail)}`);
  return new HttpError(...SAY[why]);
}

/** The longest part of a file name that comes from the project's name. */
const NAME_MAX = 60;

/** `<project>-<day or commit>.html`, of plain letters, digits and dashes: safe in a header and in every file system. `today`: for main, which has no date of its own. */
export function exportName(facts: ExportFacts, today: string): string {
  // A name that looks like a secret stays out of the file's name, also when the person lets it into the file.
  const hidden = facts.project === null || facts.refused.some((r) => r.field === "workspace.name");
  const plain = (hidden ? "" : facts.project!.slice(0, 1000).normalize("NFKD"))
    .replace(/\p{M}+/gu, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-/, "")
    .slice(0, NAME_MAX)
    .replace(/-$/, "");
  return `${plain || "designperspectives-export"}-${facts.commit?.slice(0, 7) ?? facts.date ?? today}.html`;
}

/** An export that is being made. `signal`: the one who asked is gone. `ended`: nothing of it runs any more. */
interface Making {
  signal: AbortSignal;
  ended: Promise<void>;
}

/** Whether whoever asked for an export is gone and it has ended, for which this waits. One that somebody waits for goes on. */
async function goneAndEnded({ signal, ended }: Making): Promise<boolean> {
  const within = (ms: number, what: Promise<unknown>): Promise<boolean> => {
    let timer: NodeJS.Timeout;
    const late = new Promise<boolean>((done) => (timer = setTimeout(() => done(false), ms)));
    return Promise.race([what.then(() => true), late]).finally(() => clearTimeout(timer));
  };
  const gone = new Promise<void>((done) => signal.addEventListener("abort", () => done(), { once: true }));
  return (signal.aborted || (await within(HEAR_MS, gone))) && within(END_MS, ended);
}

/** The page that waits for its download. */
interface Kept {
  page: MadePage;
  name: string;
  /** Whose it is (`ownerIn`). */
  owner: string | null;
  at: number;
  timer: NodeJS.Timeout;
}

export function registerExport(app: Hono, ctx: Ctx): void {
  const { root, codeRoot } = ctx.project;
  let making: Making | null = null;
  let kept: Kept | null = null;

  /** Take the page that waits out of `kept`. Its folder stays for the caller. */
  const taken = (): Kept | null => {
    const was = kept;
    kept = null;
    if (was) clearTimeout(was.timer);
    return was;
  };
  const drop = (): void => taken()?.page.drop();

  /** The person who asks, by name and account: a new account with the name of a removed one is somebody else. Null: nobody is signed in. */
  const ownerIn = (c: Context): string | null => {
    const name = personOf(ctx.who(c));
    return name === null ? null : JSON.stringify([name, ctx.auth.entryOf(name)?.id ?? null]);
  };

  /** The page `hash` when it waits for the person who asks. */
  const waiting = (c: Context, hash: string): Kept => {
    if (kept && ctx.now() - kept.at > KEEP_MS) drop(); // the timer stands still while the computer sleeps
    if (!kept || kept.owner !== ownerIn(c) || kept.page.facts.hash !== hash) throw new HttpError(404, GONE);
    return kept;
  };

  /** Whether what a role cannot see is what it was when the page was made. */
  const sameRole = (was: ForRole | null): boolean => {
    try {
      return JSON.stringify(roleNow(root, was?.id ?? null)) === JSON.stringify(was);
    } catch (e) {
      if (e instanceof NotMade) return false;
      throw e;
    }
  };

  app.post("/api/export", async (c) => {
    needHere(ctx, c);
    const ask = askOf(await objBody(c));
    const { signal } = c.req.raw;
    while (making) {
      const other: Making = making;
      // The other one can also have ended by itself meanwhile.
      if (!(await goneAndEnded(other)) && making === other) throw new HttpError(409, BUSY);
    }
    if (signal.aborted) throw said(new NotMade("cancelled", ""));
    let end!: () => void;
    making = { signal, ended: new Promise((done) => (end = done)) };
    try {
      const page = await makePage({ ...ask, root, codeRoot }, signal);
      try {
        needStill(ctx, c);
        if (signal.aborted) throw new NotMade("cancelled", "");
      } catch (e) {
        page.drop();
        throw e;
      }
      const name = exportName(page.facts, isoDay(new Date(ctx.now())));
      const mine: Kept = { page, name, owner: ownerIn(c), at: ctx.now(), timer: setTimeout(drop, KEEP_MS).unref() };
      drop();
      kept = mine;
      // Gone before the whole answer reached them: nobody knows the hash then.
      signal.addEventListener("abort", () => kept === mine && drop(), { once: true });
      return c.json({ hash: page.facts.hash, name, report: page.facts } satisfies ExportMade);
    } catch (e) {
      throw said(e);
    } finally {
      making = null;
      end();
    }
  });

  app.post("/api/export/file", async (c) => {
    needHere(ctx, c);
    const b = await objBody(c);
    onlyFields(b, "hash", "allow");
    const [hash, allow] = [needStr(b, "hash"), strList(b.allow, '"allow"')];
    const { page, name } = waiting(c, hash);
    if (!sameRole(page.role)) {
      drop();
      throw new HttpError(409, ROLES_CHANGED);
    }
    const refused = new Set(page.facts.refused.map((r) => r.field));
    if (allow.some((field) => !refused.has(field))) throw new HttpError(422, '"allow" names a field that the report does not list as one that looks like a secret.');
    const open = refused.size - new Set(allow).size;
    if (open)
      throw new HttpError(
        422,
        `${open === 1 ? "One field looks" : `${open} fields look`} like a secret and ${open === 1 ? "is" : "are"} not ticked. Tick each of them, or change the model and make the export again.`,
      );
    if (refused.size && !page.current()) {
      drop();
      throw new HttpError(409, CHANGED_SINCE);
    }
    taken(); // from here on it is this request's: a second one finds nothing
    let bytes: Buffer;
    try {
      bytes = await fs.promises.readFile(page.file, { flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW });
    } catch (e) {
      logError("designPerspectives: an export that was ready could not be read:", e);
      throw new HttpError(404, GONE);
    } finally {
      page.drop();
    }
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== hash) throw new HttpError(409, NOT_THE_SAME);
    return c.body(new Uint8Array(bytes), 200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
  });
}
