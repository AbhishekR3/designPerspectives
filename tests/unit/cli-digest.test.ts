/** `dp digest build` and `dp digest status` (COD-13, Wave 22): what they print, the choice of parts, their exit codes, and that a name cannot steer the terminal. */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DIGEST_EXIT } from "../../src/cli.js";
import { initProject, Project } from "../../src/core/project.js";
import { digestStates } from "../../src/import/digests.js";
import * as words from "../../src/shared/digestWords.js";
import { demoDir, tmpDir } from "./helpers.js";

const tsx = path.resolve("node_modules", ".bin", "tsx");
const dp = (...args: string[]) => spawnSync(tsx, ["src/cli.ts", "digest", ...args], { encoding: "utf-8" });
const digestsOf = (dir: string): string => path.join(dir, "architecture", "import", "digests");

describe("dp digest", { timeout: 90_000 }, () => {
  it("builds, says where each stands, and what changed", () => {
    const dir = demoDir();
    const none = dp("status", dir);
    expect(none.status, none.stderr).toBe(DIGEST_EXIT.done);
    expect(none.stdout).toContain("Payments Service (payments-service): not built. No digest was built yet.\n  Payments Controller (payments-controller): not built.");
    expect(fs.existsSync(digestsOf(dir))).toBe(false);

    const built = dp("build", dir);
    expect(built.status, built.stderr).toBe(DIGEST_EXIT.done);
    expect(built.stdout).toMatch(/^Built:\n {2}API Application \(api-application\)\n/);
    expect(built.stdout).toContain(words.WHERE);
    expect(dp("build", dir).stdout).toMatch(/^Unchanged:\n/);

    fs.appendFileSync(path.join(dir, "sample_code", "statements", "enrich.ts"), "\nexport const more = 1;\n");
    const after = dp("status", dir);
    expect(after.status).toBe(DIGEST_EXIT.done);
    expect(after.stdout).toContain("1 file changed: sample_code/statements/enrich.ts.");
    expect(after.stdout).toContain("Map: out of date. Some of the digests it is made from are out of date.\n");
    expect(after.stdout).toMatch(/\n5 containers and \d+ components: \d+ up to date, 2 out of date\. \d+ more without code paths\.\n$/);
  });

  it("--json prints the states as they are", async () => {
    const dir = demoDir();
    dp("build", dir);
    const r = dp("status", dir, "--json");
    expect(r.status, r.stderr).toBe(DIGEST_EXIT.done);
    expect(JSON.parse(r.stdout)).toEqual(await digestStates(new Project(dir), { budgetMs: null }));
  });

  it("builds one level, one container with what is inside, or one component", () => {
    const dir = demoDir();
    const one = dp("build", dir, "--component", "payments-controller");
    expect(one.status, one.stderr).toBe(DIGEST_EXIT.done);
    expect(one.stdout.split("\n").slice(0, 3)).toEqual(["Built:", "  Payments Controller (payments-controller)", words.WHERE]);
    const inside = dp("build", dir, "--container", "payments-service");
    expect(inside.stdout).toContain("Payment Orchestrator (payment-orchestrator)");
    expect(inside.stdout).not.toContain("Notification Service");
    const level = dp("build", demoDir(), "--level", "c3");
    expect(level.stdout).toContain("Channel Router (channel-router)");
    expect(level.stdout).not.toContain("Notification Service");
  });

  it("refuses two choices, a wrong kind and an unknown ID", () => {
    const dir = demoDir();
    const cases: [string[], string][] = [
      [["--level", "c2", "--component", "payments-controller"], words.ONE_CHOICE],
      [["--component", "payments-service"], '"payments-service" is a container, not a component. Name it with --container.'],
      [["--container", "payments-controller"], '"payments-controller" is a component, not a container. Name it with --component.'],
      [["--container", "internet-banking-system"], '"internet-banking-system" is a software system, not a container.'],
      [["--container", "nope"], words.noSuchPart("nope")],
    ];
    for (const [args, said] of cases) {
      const r = dp("build", dir, ...args);
      expect([r.status, r.stderr], args.join(" ")).toEqual([DIGEST_EXIT.refused, `${said}\n`]);
    }
    expect(fs.existsSync(digestsOf(dir))).toBe(false);
  });

  it("build ends with 1 when an asked part is refused, or nothing can be built", () => {
    const part = dp("build", demoDir(), "--container", "database");
    expect([part.status, part.stdout]).toEqual([DIGEST_EXIT.refused, `Refused:\n  Database (database): ${words.NO_CODE_PATHS}\n${words.NOTHING_BUILT}\n`]);
    const empty = tmpDir();
    initProject(empty);
    const nothing = dp("build", empty);
    expect([nothing.status, nothing.stderr]).toEqual([DIGEST_EXIT.refused, `${words.NO_PARTS}\n`]);
    const status = dp("status", empty);
    expect([status.status, status.stdout]).toEqual([DIGEST_EXIT.done, `${words.NO_PARTS}\n0 containers and 0 components.\n`]);
  });

  it("build ends with 1 when one part is refused and the others are built", () => {
    const dir = demoDir();
    fs.mkdirSync(path.join(digestsOf(dir), "payments-controller.json"), { recursive: true });
    const r = dp("build", dir);
    expect(r.status, r.stderr).toBe(DIGEST_EXIT.refused);
    expect(r.stdout).toContain("Built:\n");
    expect(r.stdout).toContain(`Refused:\n  Payments Controller (payments-controller): ${words.problemText("link")}\n`);
  });

  it("status ends with 1 when dP cannot look, and both with 2 without a model", () => {
    const dir = demoDir();
    fs.mkdirSync(path.join(dir, "architecture", "import"), { recursive: true });
    fs.writeFileSync(digestsOf(dir), "a file in the folder's place");
    const r = dp("status", dir);
    expect(r.status, r.stderr).toBe(DIGEST_EXIT.refused);
    expect(r.stdout).toContain("is a link or a file, not a plain folder");
    expect(dp("build", dir).status).toBe(DIGEST_EXIT.refused);
    const nowhere = tmpDir();
    expect([dp("build", nowhere).status, dp("status", nowhere).status]).toEqual([DIGEST_EXIT.noModel, DIGEST_EXIT.noModel]);
  });

  it("status ends with 1 without a code folder, and calls nothing up to date", () => {
    const dir = demoDir();
    expect(dp("build", dir).status).toBe(DIGEST_EXIT.done);
    const r = dp("status", dir, "--code-root", path.join(dir, "nowhere"));
    expect([r.status, r.stdout.split("\n")[0]], r.stderr).toEqual([DIGEST_EXIT.refused, words.NO_CODE_HERE]);
    expect(r.stdout.split(words.NO_CODE_HERE)).toHaveLength(2); // said once
    expect(r.stdout).toContain("Payments Service (payments-service): not checked (");
    expect(r.stdout).not.toContain(`: ${words.STATE_LABEL.current}`);
  });

  it("status says of a digest that came with the project that it was not built on this computer", () => {
    const dir = demoDir();
    expect(dp("build", dir).status).toBe(DIGEST_EXIT.done);
    expect(dp("status", dir).stdout).not.toContain(words.PROMPT_STATE.notBuiltHere);
    // What a clone has: the files of architecture/, and nothing of .dp/.
    fs.rmSync(path.join(dir, ".dp"), { recursive: true });
    const { status, stdout } = dp("status", dir);
    expect(status).toBe(DIGEST_EXIT.done);
    expect(stdout).toContain("Payments Service (payments-service): up to date, not built on this computer (");
  });

  it("prints no control or direction character of a name", () => {
    const dir = demoDir();
    const file = path.join(dir, "architecture", "workspace.json");
    const evil = "Bad\u001b[31mred\u202eName\nTwo";
    fs.writeFileSync(
      file,
      fs.readFileSync(file, "utf-8").replace('"Payments Service"', () => JSON.stringify(evil)),
    );
    for (const r of [dp("build", dir), dp("status", dir)]) {
      expect(r.status, r.stderr).toBe(DIGEST_EXIT.done);
      expect(r.stdout).toContain("Bad [31mred Name Two (payments-service)");
      // eslint-disable-next-line no-control-regex
      expect(r.stdout + r.stderr).not.toMatch(/[\u001b\u202e]/);
    }
  });
});
