/**
 * Who should hear of what changed between two versions (Wave 13), with their contract files: the one way to ask `consumersToTell`
 * (impact.ts). The compare answer, the apply and rebase previews of a draft and `dp diff` use it; it is not part of `diffModels`.
 *
 * The models are the ones the person sees. No file is opened, and no git is asked, unless one of them has a contract that names a file.
 */

import { contractFilesIn } from "./contracts.js";
import { ContractReader, ContractText, type ContractCode } from "./contractReader.js";
import { indexOrNull } from "./designReview.js";
import type { Snapshot } from "./diff.js";
import { consumersToTell, type ContractFiles } from "./impact.js";
import type { OrProblem } from "./rules/context.js";
import { withRealpathMemo } from "./util.js";
import type { ConsumersToTell, ContractRef, WhoToTell } from "../shared/types.js";

/** Where the contract files of the two versions are (`projectCodeGate` in src/assistant/fileGate.ts), or why they are not read. */
export interface CodeOfBoth {
  before: OrProblem<ContractCode>;
  after: OrProblem<ContractCode>;
}

type Version = Pick<Snapshot, "workspace">;

const answer = (list: ConsumersToTell[], isCut = false): WhoToTell => ({ ...(list.length ? { consumersToTell: list } : {}), ...(isCut ? { consumersCut: true as const } : {}) });

/** `code`: asked for only when there is a contract file to read. Nothing when there is nothing to tell, or a model cannot be read. */
export function consumersOfChange(before: Version, after: Version, code?: () => CodeOfBoth): WhoToTell {
  const [a, b] = [indexOrNull(before.workspace), indexOrNull(after.workspace)];
  if (!a || !b) return {};
  if (!code || !contractFilesIn(a, b)?.length) return answer(consumersToTell(before, after));
  const files = contractFilesIn(a, b) ?? [];
  const sides = code();
  return withRealpathMemo(() => {
    const [was, is] = [new ContractReader(sides.before, files), new ContractReader(sides.after, files)];
    // Without both sides nothing can be said of the files: a side that was not looked at would read as a file that is gone.
    if (was.closed !== null || is.closed !== null) return answer(consumersToTell(before, after));
    const notLookedAt = (ref: ContractRef): boolean => {
      if (ref.file === undefined) return false;
      const text = is.at(ref.file);
      return !(text instanceof ContractText) && text.state === "not-checked";
    };
    // The same holds for one file: what dp may not open now, or did not get to, is not told of.
    const old: ContractFiles = { operations: was.operations, fingerprint: (ref) => (notLookedAt(ref) ? null : was.fingerprint(ref)), isOver: () => was.isOver() };
    const list = consumersToTell(before, after, { before: old, after: is });
    return answer(list, was.isCut || is.isCut);
  });
}
