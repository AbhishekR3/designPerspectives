/** Build step: writes dist/help/corpus.json (the help corpus, see assistant/help.ts) from the repo files. Run by `npm run build` after tsc. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildRepoCorpus, repoRoot } from "./assistant/help.js";

/** Writes `<dir>/corpus.json` (stable JSON, trailing newline); returns the path. */
export function writeCorpus(dir: string, root: string = repoRoot()): string {
  const sections = buildRepoCorpus(root);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "corpus.json");
  fs.writeFileSync(file, `${JSON.stringify({ version: 1, sections }, null, 2)}\n`);
  return file;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  writeCorpus(path.join(here, "help"));
}
