/** Committing when a draft is applied (Wave 17a) counts only where somebody switched it on: a `.dp/commit.json` that came with a folder does nothing. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { keyDir } from "../../src/core/credentials.js";
import { acceptOnApply, commitsOnApply, onApplySetting, saysOnApply, setCommitsOnApply } from "../../src/core/commitSetting.js";
import { initProject } from "../../src/core/project.js";
import { copyDemoHub, createHubApp, initHub } from "../../src/server/hub.js";
import { ownGitWorld, put, shopRepo } from "./commitFixture.js";
import { Client, ok, tmpDir } from "./helpers.js";

ownGitWorld();

const ON = '{"onApply": true}';
const record = (): string => path.join(keyDir(), "commit-on-apply-accepted.json");

describe("commit on apply", () => {
  it("a file that came with the folder is ignored, on and with every change of it, until it is switched on here", () => {
    const dir = shopRepo();
    expect(onApplySetting(dir)).toBe("off");
    put(dir, ".dp/commit.json", ON);
    expect([onApplySetting(dir), commitsOnApply(dir), saysOnApply(dir)]).toEqual(["ignored", false, true]);
    setCommitsOnApply(dir, true);
    expect(onApplySetting(dir)).toBe("on");
    put(dir, ".dp/commit.json", '{"onApply": true, "other": 1}');
    expect(onApplySetting(dir)).toBe("ignored");
  });

  it("a copy of the folder is another folder, and off takes the OK back for the same file", () => {
    const dir = shopRepo();
    setCommitsOnApply(dir, true);
    const copy = path.join(tmpDir(), "copy");
    fs.cpSync(dir, copy, { recursive: true });
    expect([onApplySetting(dir), onApplySetting(copy)]).toEqual(["on", "ignored"]);
    const file = path.join(dir, ".dp/commit.json");
    const on = fs.readFileSync(file);
    setCommitsOnApply(dir, false);
    expect([onApplySetting(dir), saysOnApply(dir)]).toEqual(["off", false]);
    fs.writeFileSync(file, on);
    expect(onApplySetting(dir)).toBe("ignored");
  });

  it("accepting what the folder says changes no file of the project, and does nothing when it says nothing", () => {
    const dir = shopRepo();
    acceptOnApply(dir);
    expect(fs.existsSync(record())).toBe(false);
    const file = put(dir, ".dp/commit.json", ON);
    acceptOnApply(dir);
    expect(onApplySetting(dir)).toBe("on");
    expect(fs.readFileSync(file, "utf-8")).toBe(ON);
  });

  it("is forgotten when dp makes a new project in the folder: the file is the same in every project", () => {
    const dir = path.join(tmpDir(), "shop");
    initProject(dir);
    setCommitsOnApply(dir, true);
    const file = fs.readFileSync(path.join(dir, ".dp/commit.json"));
    fs.rmSync(dir, { recursive: true });
    initProject(dir);
    fs.mkdirSync(path.join(dir, ".dp"));
    fs.writeFileSync(path.join(dir, ".dp/commit.json"), file);
    expect(onApplySetting(dir)).toBe("ignored");
  });

  it("is forgotten when dp makes the demo hub's projects and its catalog again, and stays for one that is still there", () => {
    const hub = path.join(tmpDir(), "hub");
    copyDemoHub(hub);
    const roots = ["onboarding", "payments", "catalog"].map((name) => path.join(hub, name));
    for (const root of roots) setCommitsOnApply(root, true);
    const file = fs.readFileSync(path.join(hub, "payments", ".dp/commit.json"));
    for (const root of roots.slice(1)) fs.rmSync(root, { recursive: true });
    copyDemoHub(hub);
    for (const root of roots.slice(1)) put(root, ".dp/commit.json", file.toString());
    expect(roots.map(onApplySetting)).toEqual(["on", "ignored", "ignored"]);
  });

  it("is forgotten when a hub deletes the project's files, and stays when it only takes the project off its list", async () => {
    const dir = path.join(tmpDir(), "hub");
    initHub(dir, { name: "Hub" });
    const { app, hub } = createHubApp(dir, { localAdmin: true });
    const c = new Client("", {}, app).from("127.0.0.1");
    const entries = (): string[] => Object.keys((JSON.parse(fs.readFileSync(record(), "utf-8")) as { accepted: object }).accepted).map((f) => path.basename(f));
    for (const id of ["till", "bank"]) {
      await ok(c.post("/api/hub/projects", { id, name: id, folder: id }));
      await ok(c.header("X-DP-Project", id).put("/api/commit/on-apply", { on: true }));
    }
    expect(entries()).toEqual(["bank", "till"]);
    await hub.removeProject("till", { deleteFiles: true });
    expect(fs.existsSync(path.join(dir, "till"))).toBe(false);
    expect(entries()).toEqual(["bank"]);
    await hub.removeProject("bank");
    expect([entries(), onApplySetting(path.join(dir, "bank"))]).toEqual([["bank"], "on"]);
  });

  it("a record that others can write accepts nothing, and stops switching it on before anything is written", () => {
    const dir = shopRepo();
    setCommitsOnApply(dir, true);
    fs.chmodSync(record(), 0o666);
    expect(onApplySetting(dir)).toBe("ignored");
    const other = shopRepo();
    expect(() => setCommitsOnApply(other, true)).toThrow(/commit-on-apply-accepted\.json .*other accounts/);
    expect(fs.existsSync(path.join(other, ".dp/commit.json"))).toBe(false);
    setCommitsOnApply(dir, false);
    expect(onApplySetting(dir)).toBe("off");
  });
});
