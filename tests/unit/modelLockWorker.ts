/**
 * Another process of model-lock.test.ts, which works on a project beside others. `node --import tsx tests/unit/modelLockWorker.ts JOB ROOT NAME COUNT`:
 * each one makes the file `<NAME>.ready` in ROOT and waits until `go` is there, so that they all begin together.
 *
 *   edits   COUNT edits of main and COUNT of the draft "Shared", each adds a person named after NAME
 *   drafts  COUNT drafts, whose titles differ from another process's but give the same ID
 *   turns   COUNT times in the lock, each adds 1 to the file `count`; where there is no lock, one that was left is put there
 *   hold    takes the lock, makes `held`, and never ends
 */

import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Drafts } from "../../src/core/drafts.js";
import { createElement } from "../../src/core/modelEdits.js";
import { LOCK_FILE, LOCK_FOLDER, ProjectBusy, lockEnv, withModelLock } from "../../src/core/modelLock.js";
import { Project } from "../../src/core/project.js";

const [job, root, name, count] = process.argv.slice(2);
if (!job || !root || !name) throw new Error("JOB, ROOT and NAME are needed.");
const times = Number(count ?? 0);
const at = (file: string): string => path.join(root, file);
const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** A computer that is busy with other tests can let one process wait too long: the change is then refused and not lost, and made again. */
function sure(change: () => void): void {
  for (;;) {
    try {
      return change();
    } catch (e) {
      if (!(e instanceof ProjectBusy)) throw e;
    }
  }
}

/** Leave a lock as a process does that was killed, when there is none. */
function leaveOne(): void {
  const own = at(`${name}.tmp`);
  fs.writeFileSync(own, JSON.stringify({ id: randomBytes(8).toString("hex"), pid: 2_000_000_000, host: lockEnv.host() }));
  try {
    fs.linkSync(own, at(`${LOCK_FOLDER}/${LOCK_FILE}`)); // whole at once
  } catch {
    // Somebody holds it.
  }
  fs.rmSync(own);
}

const jobs: Record<string, () => void> = {
  edits() {
    const main = new Project(root);
    const drafts = new Drafts(main);
    const add = (p: Project, i: number): void => sure(() => void p.edit((ws) => createElement(ws, { kind: "person", name: `${name} ${i}` })));
    for (let i = 0; i < times; i++) {
      add(main, i);
      add(drafts.get("shared"), i);
    }
  },
  drafts() {
    const drafts = new Drafts(new Project(root));
    for (let i = 0; i < times; i++) sure(() => void drafts.create(`Plan ${i}${name}`));
  },
  turns() {
    for (let i = 0; i < times; i++) {
      sure(() =>
        withModelLock(root, () => {
          fs.closeSync(fs.openSync(at("inside"), "wx")); // fails when another one is inside
          const n = Number(fs.readFileSync(at("count"), "utf-8"));
          if (i % 10 === 0) pause(1);
          fs.writeFileSync(at("count"), String(n + 1));
          fs.rmSync(at("inside"));
        }),
      );
      leaveOne();
    }
  },
  hold() {
    withModelLock(root, () => {
      fs.writeFileSync(at("held"), "");
      pause(600_000);
    });
  },
};

const work = jobs[job];
if (!work) throw new Error(`There is no job ${job}.`);
fs.writeFileSync(at(`${name}.ready`), "");
while (!fs.existsSync(at("go"))) pause(1);
work();
