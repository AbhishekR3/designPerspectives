/**
 * What two steps of a draft's history do beside changing its model (Wave 36, DRF-03): a change that a person's coding agent makes
 * (`AgentChange`), and putting the draft back to before such changes (`PutBack`).
 *
 * Both change `agent` in draft.json, the mark that says who changed the draft last through an agent. It is written before the model and
 * with it, all or nothing (`StepEffect`), so no change of an agent is ever without it. Undoing the step brings back the mark that was there.
 * An agent's change also has its copy first (draftCopies.ts): what cannot be kept is not changed.
 */

import fs from "node:fs";
import path from "node:path";
import { agentMark, COPIES_FOLDER, type DraftCopies, type KeptChange, type NewChange } from "./draftCopies.js";
import { DRAFT_FILE } from "./draftFiles.js";
import type { BaseSwap } from "./drafts.js";
import { readMeta } from "./drafts.js";
import { logError } from "./logContext.js";
import { ModelError } from "./modelEdits.js";
import type { StepEffect, StepWay } from "./project.js";
import { NoCopy } from "./recovery.js";
import { atomicWrite, present, readPlainFile, stableJson } from "./util.js";
import type { AgentMark } from "../shared/types.js";

/** The mark in a draft's draft.json, changed with a step. Whatever else the file holds stays, also what somebody changes between the steps. */
export class MarkSwap {
  private readonly file: string;
  /** The mark before the step. */
  readonly was: AgentMark | null;
  /** The file before the call that is being made; null: there was none. Undefined: it was not changed. */
  private old: Buffer | null | undefined;

  /** `folder`: the draft's. Throws a ModelError when its draft.json is there and cannot be read: a mark that dp cannot write would be missing. */
  constructor(
    folder: string,
    private readonly to: AgentMark | null,
  ) {
    this.file = path.join(folder, DRAFT_FILE);
    this.was = agentMark(this.read().agent);
  }

  private read(): Record<string, unknown> {
    const meta = readMeta(this.file);
    if (!meta && present(this.file))
      throw new ModelError(
        `The details of this draft (its ${DRAFT_FILE}) cannot be read, so dP cannot note there that an agent changed it. Nothing was changed. Fix or remove that file, then try again.`,
      );
    return meta ?? {}; // a draft made by hand can be without them
  }

  /** Whether the step can be taken: throws when it cannot. */
  check(): void {
    this.read();
  }

  put(way: StepWay): void {
    const { agent: _had, ...others } = this.read();
    const mark = way === "redo" ? this.to : this.was;
    const now = mark ? { ...others, agent: mark } : others;
    this.old = readPlainFile(this.file);
    if (Object.keys(now).length) atomicWrite(this.file, stableJson(now));
    else fs.rmSync(this.file, { force: true });
  }

  /** After a failure. Whether the file is as it was. Never throws. */
  rollback(): boolean {
    const { old } = this;
    this.old = undefined;
    try {
      if (old === undefined || readPlainFile(this.file)?.equals(old ?? Buffer.alloc(0))) return true;
      if (old) atomicWrite(this.file, old);
      else fs.rmSync(this.file, { force: true });
      return true;
    } catch (e) {
      logError(`Could not put a draft's ${DRAFT_FILE} back:`, e);
      return false;
    }
  }
}

/** A change that an agent makes in a draft. */
export class AgentChange implements StepEffect {
  readonly kind = "agent";
  private first = true;
  private kept: KeptChange | null = null;

  constructor(
    private readonly copies: DraftCopies,
    private readonly id: string,
    private readonly mark: MarkSwap,
    /** Only for the first time: it holds the draft twice. */
    private change: Omit<NewChange, "agent"> | null,
  ) {}

  check(): void {
    this.mark.check();
  }

  before(way: StepWay): void {
    if (this.first && this.change) {
      try {
        this.kept = this.copies.keep(this.id, { ...this.change, agent: this.mark.was });
      } catch (e) {
        if (!(e instanceof NoCopy)) throw e;
        throw new ModelError(`dP keeps a copy of a draft before an agent changes it, so that a person can put it back, and that did not work: ${e.message}. Nothing was changed.`);
      }
    }
    this.mark.put(way);
  }

  rollback(_way: StepWay, whole: boolean): string | void {
    const all = this.mark.rollback() && whole;
    // The copy goes only when nobody needs it.
    if (all) this.kept?.undo();
    this.kept = null;
    if (!all) return `dP could not put everything back: what the draft held before is in ${COPIES_FOLDER}, in the folder that was changed last.`;
  }

  done(): void {
    this.kept?.done();
    this.kept = null;
    this.change = null;
    this.first = false;
  }
}

/** A draft goes back to before the changes of an agent, with its copy of main and the mark that it had then. */
export class PutBack implements StepEffect {
  readonly kind = "back";

  constructor(
    private readonly base: BaseSwap,
    private readonly mark: MarkSwap,
  ) {}

  check(way: StepWay): void {
    this.base.check(way);
    this.mark.check();
  }

  before(way: StepWay): void {
    this.mark.put(way);
    this.base.before(way);
  }

  after(way: StepWay): void {
    this.base.after(way);
  }

  rollback(way: StepWay): void {
    this.base.rollback(way);
    this.mark.rollback();
  }

  done(way: StepWay): void {
    this.base.done(way);
  }

  hashes(): Iterable<string> {
    return this.base.hashes();
  }
}
