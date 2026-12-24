/**
 * Refresh demo/bmo-eval/help-corpus.json, the frozen help corpus of the BMO evaluation, from the live docs (README, the user guide, planned-change, the security model, the
 * changelog, the decisions, the CLI help and the help card's hints). Run on purpose, from the repository root:  npx tsx scripts/make-help-corpus.ts
 * Then run `npm run dp -- bmo eval --canned` and fix any canned answer under demo/bmo-eval/answers/help/ that no longer scores as its kind says.
 */

import path from "node:path";
import { atomicWrite } from "../src/core/util.js";
import { CASES_DIR, helpCorpusJson, HELP_CORPUS_FILE } from "../src/assistant/eval.js";
import { buildRepoCorpus } from "../src/assistant/help.js";

const file = path.join(CASES_DIR, HELP_CORPUS_FILE);
atomicWrite(file, helpCorpusJson(buildRepoCorpus()));
console.log(`Wrote ${file}`);
