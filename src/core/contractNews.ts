/**
 * The contracts that changed for somebody, for what is asked often (the bell and the home page's "N new"): the open findings
 * `contract/breaking` and `contract/changed` of main, made by the contract check alone, through the same settings, acknowledgements
 * and hiding as every finding. Remembered until the model, a contract file or what dp may read (the form and the scan of the code
 * import) changes; an answer that was not finished in time is not remembered. Also the stamps of those files, which the home page's
 * cards are remembered by too.
 */

import fs from "node:fs";
import path from "node:path";
import { contractFilesIn, contractStamp, idOf } from "./contracts.js";
import { indexOrNull } from "./designReview.js";
import { computeContractFindings, type FindingsInput } from "./findingChecks.js";
import type { HiddenInput } from "./findings.js";
import type { Project } from "./project.js";
import { readRules } from "./rules/settings.js";
import { importDir, REVIEWS_DIR } from "../import/lastImport.js";

/** One open finding about a contract that changed. */
export interface ContractNews {
  /** The finding's ID: another one when the contract changes again. */
  id: string;
  title: string;
  /** The elements that use what changed. */
  consumers: string[];
}

/** The contract files that a project's model names, looked up again only when the model changed; null: it has no contract. */
const contractFiles = new WeakMap<Project, { revision: Project["revision"]; files: readonly string[] | null }>();

function filesOf(project: Project): readonly string[] | null {
  let known = contractFiles.get(project);
  if (known?.revision !== project.revision) {
    const index = indexOrNull(project.workspace);
    contractFiles.set(project, (known = { revision: project.revision, files: index && contractFilesIn(index) }));
  }
  return known.files;
}

/** The state of a project's contract files: a change there makes findings, and changes nothing of the model. */
export const contractsStamp = (project: Project): string => contractStamp(filesOf(project) ?? [], project);

/** The state of the code import's own files: the form and `ignore.json` say which files dp may read, and some rules read the scan, the levels marked final and the review of each import draft. */
export function importStamp(modelDir: string): string {
  const stamp = (dir: string): string => {
    try {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile())
        .map(({ name }) => [name, fs.statSync(path.join(dir, name))] as const)
        .map(([name, st]) => `${name}:${st.mtimeMs}:${st.size}`)
        .join(",");
    } catch {
      return ""; // no import yet, or a folder that cannot be read: the checks say so
    }
  };
  const dir = importDir(modelDir);
  return `${stamp(dir)}/${stamp(path.join(dir, REVIEWS_DIR))}`;
}

/** By the project or, for a person with a rule, by their sight, which is one for each rule. */
const known = new WeakMap<object, { key: string; news: ContractNews[] }>();

/** What a person with a rule may not see, and who they are to the memory of this module. */
export interface NewsFor {
  sight: object;
  hidden: () => HiddenInput;
}

/** `code`: the code and the gate contract files are read through, asked for only when something has to be worked out. */
export function contractNews(project: Project, code: () => NonNullable<FindingsInput["contracts"]>, seen: NewsFor | null = null): ContractNews[] {
  if (!filesOf(project)) return [];
  const key = `${project.revision}|${contractsStamp(project)}|${importStamp(project.dir)}`;
  const by = seen?.sight ?? project;
  const hit = known.get(by);
  if (hit?.key === key) return hit.news;

  const { workspace, sidecar } = project;
  const index = indexOrNull(workspace);
  const { items, contracts } = computeContractFindings({ workspace, index, rules: readRules(sidecar), hidden: seen?.hidden(), contracts: code() });
  const consumers = new Map<string, Set<string>>();
  for (const item of contracts?.contracts.flatMap((c) => c.items) ?? []) {
    if (!item.finding) continue;
    const id = idOf(item.finding);
    consumers.set(id, (consumers.get(id) ?? new Set()).add(item.elementId));
  }
  const news = items
    .map((i) => i.finding)
    .filter((f) => !f.acknowledged && (f.rule === "contract/breaking" || f.rule === "contract/changed"))
    .map((f) => ({ id: f.id, title: f.title, consumers: [...(consumers.get(f.id) ?? [])] }));
  if (!contracts?.isCut) known.set(by, { key, news });
  return news;
}
