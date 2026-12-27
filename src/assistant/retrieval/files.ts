/**
 * Which files the word index takes, and in which order (Wave 14b). The order counts when a cap or a time limit cuts the work: code first,
 * then docs, then tests and samples, then data. In path order everything after `tests/` would be left out of a first search.
 */

import path from "node:path";
import { isTestFile } from "../../core/codeReader.js";
import { isCodeFile, languageOf } from "../../core/fileTypes.js";
import { BINARY_EXTENSIONS } from "../../import/scan.js";
import { isContextFile } from "../contextFile.js";

/** `late`: tests, fixtures, samples and generated code: they repeat the words of the code they are about. */
export type FileClass = "code" | "docs" | "late" | "data";
const ORDER = { code: 0, docs: 1, late: 2, data: 3 } as const satisfies Record<FileClass, number>;

/** Folders (lower case) that hold tests, samples or code nobody wrote here. */
const LATE_FOLDERS: ReadonlySet<string> = new Set([
  ...["test", "tests", "__tests__", "spec", "specs", "e2e", "testdata", "fixture", "fixtures", "__fixtures__", "mocks", "__mocks__", "__snapshots__"],
  ...["example", "examples", "sample", "samples", "demo", "demos"],
  ...["generated", "vendor", "third_party", "third-party", "thirdparty"],
]);
/** `com/example/shop` is a package name, no example. */
const PACKAGE_STARTS: ReadonlySet<string> = new Set(["com", "org", "net", "io"]);
/** Data types that are read like code: people write them by hand, and a question can be about them. */
const LIKE_CODE: ReadonlySet<string> = new Set(["sql", "shell", "html", "css"]);

const LOCK_FILES: ReadonlySet<string> = new Set(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "go.sum", "packages.lock.json", "gradle.lockfile"]);
const SKIPPED_NAME = /\.(?:lock|map|svg|min\.[a-z]{1,4})$/;

export const isMarkdown = (file: string): boolean => /\.md$/i.test(file);
const isProse = (file: string): boolean => isMarkdown(file) || /\.(?:txt|rst|adoc)$/i.test(file);

/** The class of a file by its path alone, or null for one the index leaves out: a lock file, a minified or source map file, a picture, a binary type. */
export function classOf(file: string): FileClass | null {
  const lower = file.toLowerCase();
  const name = path.posix.basename(lower);
  if (LOCK_FILES.has(name) || SKIPPED_NAME.test(name) || BINARY_EXTENSIONS.has(path.posix.extname(name))) return null;
  const folders = lower.split("/").slice(0, -1);
  if (folders.some((f, i) => LATE_FOLDERS.has(f) && !(f === "example" && PACKAGE_STARTS.has(folders[i - 1] ?? "")))) return "late";
  if (isTestFile(file)) return "late";
  if (isProse(file)) return "docs";
  return isCodeFile(file) || LIKE_CODE.has(languageOf(file) ?? "") ? "code" : "data";
}

/** The files the index takes, with their class, in the order they are read. `paths` is in path order, which stays inside a class. */
export function inReadingOrder(paths: readonly string[]): { path: string; cls: FileClass }[] {
  return paths
    .flatMap((p) => {
      const cls = classOf(p);
      return cls ? [{ path: p, cls }] : [];
    })
    .sort((a, b) => ORDER[a.cls] - ORDER[b.cls] || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Prose can be long; a longer file of any other type is data or generated code. */
const PROSE_MAX_BYTES = 1024 * 1024;
const FILE_MAX_BYTES = 256 * 1024;
/** Code whose lines are longer than this on average is minified. */
const MINIFIED_LINE = 500;
/** A file with a NUL character among its first this many is binary. */
const BINARY_PROBE = 8192;

/** Whether the text of a file is worth its words: not too long, not binary, not minified, and not made by dp from the model (`dp context --write`), which is searched itself. */
export function indexable(file: string, text: string): boolean {
  const prose = isProse(file);
  const bytes = Buffer.byteLength(text, "utf-8");
  if (bytes > (prose ? PROSE_MAX_BYTES : FILE_MAX_BYTES)) return false;
  if (text.slice(0, BINARY_PROBE).includes("\u0000")) return false;
  if (prose) return !isContextFile(text);
  let lines = 1;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) lines++;
  return text.length <= 2 * MINIFIED_LINE || text.length / lines <= MINIFIED_LINE;
}
