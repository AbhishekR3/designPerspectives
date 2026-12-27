/**
 * The contracts that changed for somebody, for what is asked often (the bell and the home page's "N new"): the open findings
 * `contract/breaking` and `contract/changed` of main, made by the contract check alone, through the same settings, acknowledgements
 * and hiding as every finding. Remembered until the model or a contract file changes. Also the stamp of those files, which the home
 * page's cards are remembered by too.
 */

import { contractFilesIn, contractStamp, idOf } from "./contracts.js";
import { indexOrNull } from "./designReview.js";
import { computeContractFindings, type FindingsInput } from "./findingChecks.js";
import type { HiddenInput } from "./findings.js";
import type { Project } from "./project.js";
import { readRules } from "./rules/settings.js";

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
  const key = `${project.revision}|${contractsStamp(project)}`;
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
  known.set(by, { key, news });
  return news;
}
