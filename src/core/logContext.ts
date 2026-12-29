/**
 * The request a server log line belongs to (HUB-04): the project and the signed-in person. The server runs each request
 * inside `runWithLogContext` (server/requestLog.ts), so a line written with `logError` or `logLine` while it runs starts
 * with `[project payments, person ann]`. A part that is not known is left out: a single project has no project ID, the
 * hub's own routes belong to no project, and nobody is named before sign-in or with sign-in off. Outside a request (the
 * CLI, a server starting up) the text is written exactly as given. No server imports: the model, drafts, roles and BMO
 * code log through it too.
 */

import { AsyncLocalStorage } from "node:async_hooks";

/** What a request's lines name: the project's ID in a hub (null: a single project, or the hub itself) and the person (null: nobody). */
export interface LogContext {
  project: string | null;
  person: string | null;
}

const current = new AsyncLocalStorage<LogContext>();

/** Run `fn` (one request) with `ctx` as its log context. `ctx` itself is kept: `setLogPerson` changes it, and the caller sees the change. */
export function runWithLogContext<T>(ctx: LogContext, fn: () => T): T {
  return current.run(ctx, fn);
}

/** Name the signed-in person (null: nobody) in the rest of the current request's lines. Outside a request nothing changes. */
export function setLogPerson(name: string | null): void {
  const ctx = current.getStore();
  if (ctx) ctx.person = name;
}

/** `[project payments, person ann] ` for the current request, or "" (outside a request, or neither is known). */
function prefix(): string {
  const ctx = current.getStore();
  if (!ctx) return "";
  const parts = [ctx.project === null ? null : `project ${ctx.project}`, ctx.person === null ? null : `person ${ctx.person}`].filter((p) => p !== null);
  return parts.length ? `[${parts.join(", ")}] ` : "";
}

/** Write `message` on standard error (through console.error) with the request's prefix, followed by `err` (with its stack) when given. */
export function logError(message: string, err?: unknown): void {
  if (err === undefined) console.error(prefix() + message);
  else console.error(prefix() + message, err);
}

/** Why the system refused, in a few words and without a path. */
const WHY: Readonly<Record<string, string>> = { EACCES: "no permission", EPERM: "not permitted", EROFS: "the disk is read-only", ENOSPC: "the disk is full" };
/** The same for a code of the system ("EACCES"); a code with no words here as it is. */
export const whyRefused = (code: string): string => WHY[code] ?? code;

/**
 * A problem that the work went on past: `what` could not be done, and `then` says how it went on (with its comma or semicolon). In a request
 * this is `logError`, with the stack. At a terminal a person reads it, so it is one line: the reason in a few words, when the system gave one.
 */
export function logWentOn(what: string, then: string, err: unknown): void {
  if (current.getStore()) return logError(what + then, err);
  const code = err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : null;
  console.error(`${what}${code === null ? "" : ` (${whyRefused(code)})`}${then}.`);
}

/** Write a line that reports no error (such as who removed a project) on standard error, with the request's prefix. */
export function logLine(message: string): void {
  console.error(prefix() + message);
}
