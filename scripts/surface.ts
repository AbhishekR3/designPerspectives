/**
 * The public surface snapshot (Wave 28a): what users and scripts can rely on, written to tests/fixtures/surface.json
 * and compared with the live code by tests/unit/surface.test.ts, so a change to it is never made by accident.
 *
 *   npm run surface:update    write tests/fixtures/surface.json from the code
 *   npm run surface:check     exit 1 with a short list of what changed when the file is out of date
 *
 * What the file lists, each read from the code (not from a copy):
 * - `commands`: the `dp` command tree from commander (`program()` in src/cli.ts): each command's name path, aliases,
 *   arguments (in order: their position is the surface) and options (flags, whether they take a value, default,
 *   choices). Descriptions and help text are left out on purpose: a wording change is not a surface change.
 * - `routes`: every /api route of a single-project app (after the role check, `dpAuthorize`) with its permission:
 *   the ROUTE_RULES entry (src/server/auth.ts), or "open" for a GET with none. A single-project app mounts the
 *   hub-level routes too (/api/hub, /api/home, /api/catalog*, /api/credentials*), so this one list covers them.
 * - `hubRoutes`: the routes only a hub answers (src/server/hub.ts). The hub app does not use ROUTE_RULES: these
 *   check the role in their handler (`needAdmin`), so their permission reads "handler".
 * - `actions`: the permission names (ACTIONS in auth.ts).
 * - `roles`: per starter role (ROLES in src/core/users.ts), the actions `decide()` allows: `always` on main and in
 *   anyone's draft, `ownDraftsOnly` in a draft the user started. Not shown, because they do not depend on the role:
 *   a read-only server (everyone is a viewer), a git version `ref:` (no edit or code for anyone), and the BMO
 *   settings' `allowedRoles` plus the draft rights a BMO task needs on top of "bmo.run".
 * - `roleFiles`: the role definition files (Wave 26, src/core/roles.ts): where they live (`architecture/roles.json`, in git,
 *   and the accepted copy `.dp/roles-accepted.json`), the keys of one role, the permission names a file may grant (project),
 *   a person holds directly (hub) and a file may not name yet (reserved), and the presets (id: permissions, default lens).
 *   Permissions keep the order of PROJECT_PERMISSIONS: it is the order a role file is written in.
 * - `conversationFile`: a stored BMO conversation (Wave 33, CONVERSATION_FILE in src/assistant/conversations.ts, which its strict
 *   parser reads too): where it is, the fields each object must or may have, and the values of its fixed fields. Later versions
 *   read these files, and one with a field they do not know is not shown.
 * - `exitCodes`: `dp check` (CHECK_EXIT in src/cli.ts), `dp checklist` (CHECKLIST_EXIT), `dp metrics` (METRICS_EXIT), `dp contracts` (CONTRACTS_EXIT), `dp digest` (DIGEST_EXIT), `dp commit` (COMMIT_EXIT), `dp roles accept` (ROLES_EXIT), `dp bmo eval` (BMO_EVAL_EXIT), `dp mcp` (MCP_EXIT) and `dp export html` (EXPORT_EXIT in src/export/exportHtml.ts).
 * - `importSchemaVersion`: IMPORT_SCHEMA_VERSION (src/import/schema.ts).
 * - `dpPropertyKeys`: DP_PROPERTY_KEYS (src/core/modelEdits.ts).
 * - `traceAttributes`: the span attributes of dp's own that a person writes into their services' traces
 *   (TRACE_ELEMENT_ATTRIBUTE in src/core/traces.ts); the standard OpenTelemetry attributes dp reads are not dp's to promise.
 *
 * Objects are written with sorted keys and lists sorted (command arguments keep their order), then laid out by
 * Prettier, so the same code always gives the same bytes.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Command } from "commander";
import * as prettier from "prettier";
import { BMO_EVAL_EXIT, CHECK_EXIT, CHECKLIST_EXIT, COMMIT_EXIT, CONTEXT_EXIT, CONTRACTS_EXIT, DIGEST_EXIT, FIND_EXIT, MCP_EXIT, METRICS_EXIT, program, ROLES_EXIT } from "../src/cli.js";
import { CONVERSATION_FILE } from "../src/assistant/conversations.js";
import { EXPORT_EXIT } from "../src/export/exportHtml.js";
import { DP_PROPERTY_KEYS } from "../src/core/modelEdits.js";
import { TRACE_ELEMENT_ATTRIBUTE } from "../src/core/traces.js";
import { initProject } from "../src/core/project.js";
import { ACCEPTED_FILE, HUB_PERMISSIONS, PRESETS, PROJECT_PERMISSIONS, RESERVED_PERMISSIONS, ROLE_KEYS, ROLES_FILE } from "../src/core/roles.js";
import { ROLES } from "../src/core/users.js";
import { stableJson } from "../src/core/util.js";
import { IMPORT_SCHEMA_VERSION } from "../src/import/schema.js";
import { createApp } from "../src/server/app.js";
import { ACTIONS, decide, ROUTE_RULES, type Who } from "../src/server/auth.js";
import { copyDemoHub, createHubApp } from "../src/server/hub.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SURFACE_FILE = path.join(ROOT, "tests", "fixtures", "surface.json");
export const SURFACE_CHANGED = "The public surface changed: run `npm run surface:update` and say why in the wave's review file.";

export interface SurfaceArgument {
  name: string;
  required?: true;
  variadic?: true;
  default?: unknown;
  choices?: string[];
}
export interface SurfaceOption {
  flags: string;
  /** "none": a switch; "required" / "optional": the option's value. */
  value: "none" | "required" | "optional";
  /** The option itself must be given (requiredOption). */
  mandatory?: true;
  default?: unknown;
  choices?: string[];
  hidden?: true;
}
export interface SurfaceCommand {
  name: string;
  aliases?: string[];
  arguments?: SurfaceArgument[];
  options?: SurfaceOption[];
}
export interface SurfaceRoute {
  method: string;
  path: string;
  permission: string;
}
export interface SurfaceRole {
  always: string[];
  ownDraftsOnly: string[];
}
export interface SurfaceRoleFiles {
  files: { roles: string; accepted: string };
  roleKeys: string[];
  permissions: { project: string[]; hub: string[]; reserved: string[] };
  presets: Record<string, { permissions: string[]; defaultLens: string }>;
}
export interface SurfaceConversationFile {
  path: string;
  version: number;
  objects: Record<string, { must: string[]; may: string[] }>;
  values: Record<string, string[]>;
}
export interface Surface {
  commands: SurfaceCommand[];
  routes: SurfaceRoute[];
  hubRoutes: SurfaceRoute[];
  actions: string[];
  roles: Record<string, SurfaceRole>;
  roleFiles: SurfaceRoleFiles;
  conversationFile: SurfaceConversationFile;
  exitCodes: Record<string, Record<string, number>>;
  importSchemaVersion: number;
  dpPropertyKeys: string[];
  traceAttributes: string[];
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------- commands

function commandEntry(cmd: Command, name: string): SurfaceCommand {
  const entry: SurfaceCommand = { name };
  const aliases = cmd.aliases();
  if (aliases.length) entry.aliases = [...aliases].sort(byText);
  const args = cmd.registeredArguments.map((a) => {
    const out: SurfaceArgument = { name: a.name() };
    if (a.required) out.required = true;
    if (a.variadic) out.variadic = true;
    if (a.defaultValue !== undefined) out.default = a.defaultValue;
    if (a.argChoices) out.choices = [...a.argChoices];
    return out;
  });
  if (args.length) entry.arguments = args;
  const opts = cmd.options.map((o) => {
    const out: SurfaceOption = { flags: o.flags, value: o.required ? "required" : o.optional ? "optional" : "none" };
    if (o.mandatory) out.mandatory = true;
    if (o.defaultValue !== undefined) out.default = o.defaultValue;
    if (o.argChoices) out.choices = [...o.argChoices];
    if (o.hidden) out.hidden = true;
    return out;
  });
  if (opts.length) entry.options = opts.sort((a, b) => byText(a.flags, b.flags));
  return entry;
}

function commandTree(cmd: Command, name: string, out: SurfaceCommand[]): SurfaceCommand[] {
  out.push(commandEntry(cmd, name));
  for (const sub of cmd.commands) commandTree(sub, `${name} ${sub.name()}`, out);
  return out;
}

// ---------------------------------------------------------------- routes

/** Routes after the middleware named `after`, under /api, once per method and path. */
function apiRoutes(routes: { method: string; path: string; handler: { name: string } }[], after: string): { method: string; path: string }[] {
  const start = routes.findIndex((r) => r.handler.name === after);
  if (start < 0) throw new Error(`No ${after} middleware among the routes: scripts/surface.ts needs updating.`);
  const seen = new Map<string, { method: string; path: string }>();
  for (const r of routes.slice(start + 1)) if (r.path.startsWith("/api")) seen.set(`${r.method} ${r.path}`, { method: r.method, path: r.path });
  return [...seen.values()];
}

const byRoute = (a: SurfaceRoute, b: SurfaceRoute) => byText(a.path, b.path) || byText(a.method, b.method);

function inTemp<T>(fn: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-surface-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function routeLists(extend?: (app: ReturnType<typeof createApp>) => void): { routes: SurfaceRoute[]; hubRoutes: SurfaceRoute[] } {
  const routes = inTemp((dir) => {
    initProject(dir);
    const app = createApp(dir);
    extend?.(app);
    return apiRoutes(app.routes, "dpAuthorize").map(({ method, path: p }) => ({
      method,
      path: p,
      permission: ROUTE_RULES[`${method} ${p}`] ?? (method === "GET" ? "open" : "unlisted"),
    }));
  });
  const single = new Set(routes.map((r) => `${r.method} ${r.path}`));
  const hubRoutes = inTemp((dir) => {
    copyDemoHub(dir);
    return apiRoutes(createHubApp(dir).app.routes, "authenticate")
      .filter((r) => !single.has(`${r.method} ${r.path}`))
      .map(({ method, path: p }) => ({ method, path: p, permission: method === "GET" ? "open" : "handler" }));
  });
  return { routes: routes.sort(byRoute), hubRoutes: hubRoutes.sort(byRoute) };
}

// ---------------------------------------------------------------- roles

function roleActions(): Record<string, SurfaceRole> {
  const out: Record<string, SurfaceRole> = {};
  for (const role of ROLES) {
    const who: Who = { user: { name: "someone", role }, role, cannotSee: [], loginRequired: true, readOnlyServer: false };
    const allowed = (action: (typeof ACTIONS)[number], ref: string, author: string) => decide(action, who, ref, author) === null;
    const always = ACTIONS.filter((a) => allowed(a, "main", "another") && allowed(a, "draft:x", "another"));
    const ownDraftsOnly = ACTIONS.filter((a) => !always.includes(a) && allowed(a, "draft:x", "someone"));
    out[role] = { always: [...always].sort(byText), ownDraftsOnly: [...ownDraftsOnly].sort(byText) };
  }
  return out;
}

/** The role file format (see the file header). Paths with "/" whatever the platform. */
function roleFiles(): SurfaceRoleFiles {
  const posix = (p: string) => p.split(path.sep).join("/");
  return {
    files: { roles: posix(ROLES_FILE), accepted: posix(ACCEPTED_FILE) },
    roleKeys: [...ROLE_KEYS],
    permissions: { project: [...PROJECT_PERMISSIONS], hub: [...HUB_PERMISSIONS], reserved: [...RESERVED_PERMISSIONS] },
    presets: Object.fromEntries(PRESETS.map((r) => [r.id, { permissions: [...r.permissions], defaultLens: r.defaultLens }])),
  };
}

/** The file of a stored BMO conversation, from the lists its parser reads. */
function conversationFile(): SurfaceConversationFile {
  const { path: at, version, objects, values } = CONVERSATION_FILE;
  return {
    path: at,
    version,
    objects: Object.fromEntries(Object.entries(objects).map(([k, o]) => [k, { must: [...o.must].sort(byText), may: [...o.may].sort(byText) }])),
    values: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, [...v].sort(byText)])),
  };
}

// ---------------------------------------------------------------- the surface

/** A seam for tests/unit/guards.test.ts: a different command tree, or a hook that adds a route to the single-project app, to show the guard notices. */
export interface BuildInputs {
  program?: Command;
  extendApp?: (app: ReturnType<typeof createApp>) => void;
}

/** The live public surface. Writes nothing in the repository (the routes are read from apps over temporary folders). */
export async function buildSurface(inputs: BuildInputs = {}): Promise<Surface> {
  const commands = commandTree(inputs.program ?? program(), "dp", []).sort((a, b) => byText(a.name, b.name));
  return {
    commands,
    ...routeLists(inputs.extendApp),
    actions: [...ACTIONS].sort(byText),
    roles: roleActions(),
    roleFiles: roleFiles(),
    conversationFile: conversationFile(),
    exitCodes: {
      check: { ...CHECK_EXIT },
      checklist: { ...CHECKLIST_EXIT },
      metrics: { ...METRICS_EXIT },
      contracts: { ...CONTRACTS_EXIT },
      digest: { ...DIGEST_EXIT },
      commit: { ...COMMIT_EXIT },
      "roles accept": { ...ROLES_EXIT },
      "export html": { ...EXPORT_EXIT },
      "export csv": { ...EXPORT_EXIT },
      "bmo eval": { ...BMO_EVAL_EXIT },
      context: { ...CONTEXT_EXIT },
      "find and help": { ...FIND_EXIT },
      mcp: { ...MCP_EXIT },
    },
    importSchemaVersion: IMPORT_SCHEMA_VERSION,
    dpPropertyKeys: [...DP_PROPERTY_KEYS].sort(byText),
    traceAttributes: [TRACE_ELEMENT_ATTRIBUTE],
  };
}

/** Plain JSON with every object's keys sorted. */
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v)
        .sort(byText)
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

/**
 * The file's text: sorted keys, laid out by Prettier with the repository's settings, so `npm run format:check`
 * accepts it as written (config/prettierignore ignores tests/fixtures, so format:check skips the file and this
 * function lays it out itself).
 */
export async function surfaceText(s: Surface): Promise<string> {
  const options = JSON.parse(fs.readFileSync(path.join(ROOT, "config", "prettier.json"), "utf8")) as prettier.Options;
  return prettier.format(stableJson(sortKeys(s)), { ...options, parser: "json" });
}

// ---------------------------------------------------------------- comparing

const show = (v: unknown) => JSON.stringify(sortKeys(v));

/** One line per fact of the surface, so two surfaces compare as sets of lines. */
export function surfaceLines(s: Surface): string[] {
  const lines: string[] = [];
  for (const c of s.commands ?? []) {
    lines.push(`command ${c.name}`);
    for (const a of c.aliases ?? []) lines.push(`command ${c.name}: alias ${a}`);
    (c.arguments ?? []).forEach((a, i) => lines.push(`command ${c.name}: argument ${i + 1} ${show(a)}`));
    for (const o of c.options ?? []) lines.push(`command ${c.name}: option ${show(o)}`);
  }
  for (const r of s.routes ?? []) lines.push(`route ${r.method} ${r.path} -> ${r.permission}`);
  for (const r of s.hubRoutes ?? []) lines.push(`hub route ${r.method} ${r.path} -> ${r.permission}`);
  for (const a of s.actions ?? []) lines.push(`action ${a}`);
  for (const [role, r] of Object.entries(s.roles ?? {})) {
    lines.push(`role ${role}`);
    for (const a of r.always ?? []) lines.push(`role ${role}: ${a} always`);
    for (const a of r.ownDraftsOnly ?? []) lines.push(`role ${role}: ${a} in own drafts only`);
  }
  for (const [cmd, codes] of Object.entries(s.exitCodes ?? {})) for (const [name, code] of Object.entries(codes)) lines.push(`exit code dp ${cmd}: ${name} = ${code}`);
  const rf = s.roleFiles as Partial<SurfaceRoleFiles> | null | undefined;
  if (rf) {
    for (const [what, file] of Object.entries(rf.files ?? {})) lines.push(`role file ${what}: ${file}`);
    for (const k of rf.roleKeys ?? []) lines.push(`role file key ${k}`);
    for (const [kind, list] of Object.entries(rf.permissions ?? {})) for (const p of list) lines.push(`role file ${kind} permission ${p}`);
    for (const [id, p] of Object.entries(rf.presets ?? {})) {
      lines.push(`role file preset ${id}: default lens ${p.defaultLens}`);
      for (const x of p.permissions ?? []) lines.push(`role file preset ${id}: ${x}`);
    }
  } else if (rf === null) lines.push("roleFiles = null");
  const cf = s.conversationFile as SurfaceConversationFile | undefined;
  if (cf) {
    lines.push(`conversation file: ${cf.path}, version ${cf.version}`);
    for (const [what, o] of Object.entries(cf.objects ?? {})) {
      for (const k of o.must) lines.push(`conversation file ${what}: ${k}`);
      for (const k of o.may) lines.push(`conversation file ${what}: ${k} (may be there)`);
    }
    for (const [what, list] of Object.entries(cf.values ?? {})) for (const v of list) lines.push(`conversation file ${what} ${v}`);
  }
  for (const k of s.dpPropertyKeys ?? []) lines.push(`dp property ${k}`);
  for (const k of s.traceAttributes ?? []) lines.push(`trace attribute ${k}`);
  // Anything else at the top level (importSchemaVersion, a key a later wave adds) as one line per key.
  const listed = new Set(["commands", "routes", "hubRoutes", "actions", "roles", "roleFiles", "conversationFile", "exitCodes", "dpPropertyKeys", "traceAttributes"]);
  for (const [k, v] of Object.entries(s)) if (!listed.has(k)) lines.push(`${k} = ${show(v)}`);
  return lines;
}

/** What `actual` adds to `expected` and what it removes (a change shows as one of each). */
export function diffSurface(expected: Surface, actual: Surface): { added: string[]; removed: string[] } {
  const before = new Set(surfaceLines(expected));
  const after = new Set(surfaceLines(actual));
  return {
    added: [...after].filter((l) => !before.has(l)),
    removed: [...before].filter((l) => !after.has(l)),
  };
}

/** The message for a surface that differs from the file: the fix, then the changes (at most `max` lines each way). */
export function surfaceReport(d: { added: string[]; removed: string[] }, max = 40): string {
  const part = (sign: string, list: string[]) => [...list.slice(0, max).map((l) => `  ${sign} ${l}`), ...(list.length > max ? [`  ${sign} ... and ${list.length - max} more`] : [])];
  const body = [...part("+", d.added), ...part("-", d.removed)];
  return [SURFACE_CHANGED, ...(body.length ? body : ["  (same entries: the file is not in the form the script writes)"])].join("\n");
}

// ---------------------------------------------------------------- command line

async function main(argv: string[]): Promise<void> {
  const live = await buildSurface();
  const text = await surfaceText(live);
  if (argv.includes("--check")) {
    const file = fs.existsSync(SURFACE_FILE) ? fs.readFileSync(SURFACE_FILE, "utf8") : "";
    if (file === text) return console.log("The public surface matches tests/fixtures/surface.json.");
    const stored = (file ? JSON.parse(file) : {}) as Surface;
    console.error(surfaceReport(diffSurface(stored, live)));
    process.exit(1);
  }
  if (argv.includes("--write")) {
    fs.mkdirSync(path.dirname(SURFACE_FILE), { recursive: true });
    fs.writeFileSync(SURFACE_FILE, text);
    return console.log(
      `Wrote ${path.relative(ROOT, SURFACE_FILE)}: ${live.commands.length} commands, ${live.routes.length} routes, ${live.hubRoutes.length} hub routes, ${live.actions.length} actions.`,
    );
  }
  process.stdout.write(text);
}

const invokedDirectly = process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (invokedDirectly) await main(process.argv.slice(2));
