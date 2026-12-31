/**
 * An export as one file (PRO-18, Wave 21b; `dp export html --single-file`): the files of the folder form put into one page that opens from
 * disk, from a mail or from a web host. `singleFileHtml` is pure, and runs only after every check of those files (exportHtml.ts).
 *
 * In the page, in this order:
 *   the head      charset, viewport, the Content-Security-Policy, SINGLE_FILE_META, the title, app.css in a <style>
 *   the body      <div id="root">, then a <noscript> for a mail program or a preview that runs no script
 *   data blocks   one <script type="application/json" id="data/d-<hex16>.js"> for each such file: the JSON text of its answer, as the file holds it
 *   the layout    <script type="text/plain" id="assets/diagram-layout.js">: the text of elkjs, which the page runs when a diagram needs it, by
 *                 adding a script with exactly this text
 *   two scripts   data/index.js, then app.js, which is last because a script in the page cannot wait for the rest of it
 * A block of the first two kinds does not run by itself; the page finds it by its `id` (`ExportData` in src/shared/types.ts).
 *
 * The policy allows no address at all, and no script or style but these: it names the SHA-256 of the three scripts and of the style. So a text
 * has to reach the browser as it is here. `inlineProblem` refuses what reading a page as HTML would change (a CR, a NUL) or would take for the
 * end of a block (`</script`, `</style`, `<!--`). The data never holds the last three: `scriptJson` (snapshot.ts) escapes every "<".
 *
 * Same files, same bytes. The parts are joined as bytes: an export can be larger than one text should be.
 */

import crypto from "node:crypto";
import { isUtf8 } from "node:buffer";
import { ExportRefused } from "./asRole.js";
import { MAX_PAGE_BYTES, sizeWords } from "./limits.js";
import { INDEX_FILE, readLazy } from "./snapshot.js";

/** The generator marker of an export as one file. It is not the one of the folder form (`GENERATOR_META`), so neither is ever taken for the other. */
export const SINGLE_FILE_META = '<meta name="generator" content="designPerspectives static export in one file" />';

/** Where the pictures of a page may come from, beside its own files: data: for the pictures it makes itself, and blob: when attached files are in the export (`files`). */
export const imagesFrom = (files: boolean): string => `data:${files ? " blob:" : ""}`;

export const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const STYLE = "assets/app.css";
const LAYOUT = "assets/diagram-layout.js";
const APP = "assets/app.js";

/** Why this text cannot stand in a page as it is, or null. */
export function inlineProblem(text: Buffer): string | null {
  if (!isUtf8(text)) return "is not UTF-8 text";
  // Everything looked for is ASCII, and latin1 gives each byte as one letter.
  const [found] = /<\/script|<\/style|<!--|\r|\0/i.exec(text.toString("latin1")) ?? [];
  if (found === undefined) return null;
  return `holds ${found === "\r" ? "a carriage return" : found === "\0" ? "a NUL character" : `"${found}"`}`;
}

/** The page. `files`: every file of the folder form, by relative path. `opts.files`: attached files are among them. Refused: more than MAX_PAGE_BYTES. */
export function singleFileHtml(files: ReadonlyMap<string, Buffer>, title: string, opts: { files: boolean }): Buffer {
  const checked = (name: string, text: Buffer | undefined): Buffer => {
    if (!text) throw new Error(`The export has no ${name}.`);
    const problem = inlineProblem(text);
    if (problem) throw new Error(`The export cannot be one file: ${name} ${problem}.`);
    return text;
  };
  const textOf = (name: string): Buffer => checked(name, files.get(name));
  const [style, layout, index, app] = [textOf(STYLE), textOf(LAYOUT), textOf(INDEX_FILE), textOf(APP)];
  const blocks = [...files].flatMap(([name, data]) => (name.startsWith("data/") && name !== INDEX_FILE ? [[name, checked(name, readLazy(data)?.json)] as const] : []));
  const hash = (text: Buffer): string => `'sha256-${crypto.createHash("sha256").update(text).digest("base64")}'`;

  const parts: Buffer[] = [];
  const add = (...some: (string | Buffer)[]) => parts.push(...some.map((p) => (typeof p === "string" ? Buffer.from(p, "utf8") : p)));
  add(
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark light" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${[index, app, layout].map(hash).join(" ")}; style-src ${hash(style)}; img-src ${imagesFrom(opts.files)}; base-uri 'none'; form-action 'none'" />
    ${SINGLE_FILE_META}
    <title>${escapeHtml(title)}</title>
    <style>`,
    style,
    `</style>
  </head>
  <body>
    <div id="root"></div>
    <noscript>This page needs JavaScript: if you see this in an e-mail or a preview, save the file and open it in a browser.</noscript>
`,
  );
  for (const [name, json] of blocks) add(`    <script type="application/json" id="${name}">`, json, "</script>\n");
  add(`    <script type="text/plain" id="${LAYOUT}">`, layout, "</script>\n");
  add("    <script>", index, "</script>\n");
  add("    <script>", app, "</script>\n  </body>\n</html>\n");

  const bytes = parts.reduce((n, p) => n + p.length, 0);
  if (bytes > MAX_PAGE_BYTES)
    throw new ExportRefused(
      `The export as one file would be ${sizeWords(bytes)}, and dP writes at most ${sizeWords(MAX_PAGE_BYTES)} into one file. Leave out --single-file: the same export as a folder has no such limit. Nothing was written.`,
      "page-too-large",
    );
  return Buffer.concat(parts, bytes);
}
