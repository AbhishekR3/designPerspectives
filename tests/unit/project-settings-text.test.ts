/** A project's code folder and history in a hub (ui/src/common/projectSettingsText.ts and the rules in ui/src/startChoice.ts): when a change counts, what is said about it, the confirms of a shared folder and of one that leads to another place, when a project can get its own history, and the line about history on removal. */

import { describe, expect, it } from "vitest";
import type { HubProjectSettings } from "../../src/shared/types.js";
import { ONLY_INSIDE_HUB } from "../../src/shared/codeFolderWords.js";
import { codePanelNote, NO_CODE, notFoundPaths } from "../../ui/src/common/codeOff.js";
import { changeEffects, codeChange, codeProblemText, historyLine, saveCodeFolder } from "../../ui/src/common/projectSettingsText.js";
import {
  CODE_FOLDER_REFUSED,
  codeFolderHint,
  createProject,
  emptyCard,
  isAboutCodeFolder,
  newProjectBody,
  ownHistoryBlocked,
  sharedNames,
  type NewProjectBody,
  type StartForm,
  type StartQuestion,
} from "../../ui/src/startChoice.js";

const form = (o: Partial<StartForm> = {}): StartForm => ({ start: "empty", name: "Cards", id: null, folder: null, from: "", onlyPeopleIAdd: false, ownHistory: false, codeRoot: "", ...o });
const conflict = (data: Record<string, unknown>) => Object.assign(new Error("conflict"), { status: 409, data });
const shared = () => conflict({ detail: "shared", sharedWith: ["Shop", "Bank"] });
const leads = (leadsTo: string) => conflict({ detail: "a link", leadsTo });
const answers = (...yes: boolean[]) => {
  const asked: StartQuestion[] = [];
  return { asked, ask: (q: StartQuestion) => (asked.push(q), Promise.resolve(yes[asked.length - 1] ?? false)) };
};

describe("own history and code folder of a new project", () => {
  it("are sent only when set, and no history for the demo", () => {
    expect(newProjectBody(form())).toEqual({ id: "cards", name: "Cards", template: "empty" });
    expect(newProjectBody(form({ ownHistory: true, codeRoot: " ../code " }))).toMatchObject({ ownHistory: true, codeRoot: "../code" });
    expect(newProjectBody(form({ start: "demo", ownHistory: true }))).not.toHaveProperty("ownHistory");
  });

  it("no history where the folder has one, or the hub's folder is in a repository", () => {
    const shop = { path: "shop", model: null, code: true, git: true as const };
    const hub = { folders: [shop], repository: null };
    expect(ownHistoryBlocked(form(), hub)).toBeNull();
    expect(ownHistoryBlocked(form(), null)).toBeNull();
    expect(ownHistoryBlocked(form({ start: "code", folder: shop }), hub)).toBe("This folder has a git history of its own already.");
    expect(ownHistoryBlocked(form({ name: "Shop" }), hub)).toBe("This folder has a git history of its own already.");
    expect(ownHistoryBlocked(form(), { folders: [], repository: "work" })).toBe("The hub's folder is in the repository “work”, so this project's history is kept there.");
  });

  it("a shared folder is confirmed, after the other questions, and each yes is sent from then on", async () => {
    const sent: NewProjectBody[] = [];
    const refusals = [conflict({ existing: true, folder: "cards", workspaceName: "" }), shared(), conflict({ brought: true, hash: "h", folder: "cards", roles: [], notSecret: [] })];
    const a = answers(true, true, true);
    await createProject(
      "empty",
      newProjectBody(form({ codeRoot: "x" })),
      (b) => (sent.push(b), refusals.length ? Promise.reject(refusals.shift()) : Promise.resolve({ id: "cards", onlyPeopleIAdd: null })),
      a.ask,
    );
    expect(sent.at(-1)).toMatchObject({ adopt: true, shared: true, brought: "h", codeRoot: "x" });
    expect(a.asked[1]!.lists).toEqual([{ title: "The other projects", items: ["Shop", "Bank"] }]);
    await expect(createProject("empty", newProjectBody(form()), () => Promise.reject(shared()), answers(false).ask)).rejects.toThrow(CODE_FOLDER_REFUSED);
  });

  it("a folder that leads to another place is confirmed by the place itself, and asked about again when that changed", async () => {
    const sent: NewProjectBody[] = [];
    const refusals = [leads("/code/shop"), leads("/code/other"), shared()];
    const a = answers(true, true, true);
    await createProject(
      "empty",
      newProjectBody(form({ codeRoot: "x" })),
      (b) => (sent.push(b), refusals.length ? Promise.reject(refusals.shift()) : Promise.resolve({ id: "cards", onlyPeopleIAdd: null })),
      a.ask,
    );
    expect(sent.map((b) => b.leadsTo)).toEqual([undefined, "/code/shop", "/code/other", "/code/other"]);
    expect(a.asked[0]!.lists).toEqual([{ title: "It leads to", items: ["/code/shop"] }]);
    // A yes to sharing was for the folder before.
    const moved: NewProjectBody[] = [];
    const since = [leads("/code/shop"), shared(), leads("/code/other"), shared()];
    const b = answers(true, true, true, true);
    await createProject(
      "empty",
      newProjectBody(form({ codeRoot: "x" })),
      (body) => (moved.push(body), since.length ? Promise.reject(since.shift()) : Promise.resolve({ id: "cards", onlyPeopleIAdd: null })),
      b.ask,
    );
    expect(moved.map((x) => x.shared)).toEqual([undefined, undefined, true, undefined, true]);
    await expect(createProject("empty", newProjectBody(form()), () => Promise.reject(leads("/code/shop")), answers(false).ask)).rejects.toThrow(CODE_FOLDER_REFUSED);
    // The server asks the same again after a yes: what it says is shown, and nobody is asked for ever.
    await expect(createProject("empty", newProjectBody(form()), () => Promise.reject(leads("/code/shop")), answers(true, true).ask)).rejects.toThrow("conflict");
  });
});

describe("which refusal belongs to the code folder field", () => {
  it("one that speaks of the code folder, or names the folder that was typed; never without a typed folder", () => {
    expect(isAboutCodeFolder("/data/shop does not exist.", "../shop/")).toBe(true);
    expect(isAboutCodeFolder(ONLY_INSIDE_HUB, "/data/shop")).toBe(true);
    expect(isAboutCodeFolder('There is already a project "cards".', "../shop")).toBe(false);
    expect(isAboutCodeFolder("The code folder cannot be the whole disk.", " ")).toBe(false);
  });
});

describe("a folder outside the hub", () => {
  it("the words do not claim that the person is at another computer, and name both ways; no example is one that is refused", () => {
    expect(ONLY_INSIDE_HUB).not.toMatch(/another computer|this browser/i);
    expect(ONLY_INSIDE_HUB).toContain("while dp serve answers that computer alone");
    expect(ONLY_INSIDE_HUB).toContain("`dp serve HUB --hub --accept-code-folders`");
    expect(codeFolderHint(true)).toContain("(such as ../shop-code)");
    expect(codeFolderHint(false)).not.toContain("../");
  });
});

describe("the code folder in a project's settings", () => {
  const done = { id: "cards" } as HubProjectSettings;

  it("counts as changed only when it names another folder", () => {
    expect(codeChange({ codeRoot: null }, "  ")).toEqual({ codeRoot: null, changed: false });
    expect(codeChange({ codeRoot: "../code" }, " ../code ")).toEqual({ codeRoot: "../code", changed: false });
    expect(codeChange({ codeRoot: "../code" }, "")).toEqual({ codeRoot: null, changed: true });
  });

  it("says the drafts with planned code edits only when there are some", () => {
    expect(changeEffects(0).join(" ")).not.toContain("draft holds");
    expect(changeEffects(1).at(-1)).toBe("1 open draft holds planned code edits; its paths will mean files in the new folder.");
    expect(changeEffects(2).at(-1)).toBe("2 open drafts hold planned code edits; their paths will mean files in the new folder.");
  });

  it("is sent again with each yes, and not after a no; another failure is passed on", async () => {
    const sent: unknown[] = [];
    let first = true;
    const send = (b: unknown) => (sent.push(b), first ? ((first = false), Promise.reject(shared())) : Promise.resolve(done));
    expect(await saveCodeFolder("x", send, answers(true).ask)).toBe(done);
    expect(sent).toEqual([{ codeRoot: "x" }, { codeRoot: "x", shared: true }]);
    expect(await saveCodeFolder("x", () => Promise.reject(shared()), answers(false).ask)).toBe(false);
    const both: unknown[] = [];
    const refusals = [leads("/code/shop"), shared()];
    expect(await saveCodeFolder("x", (b) => (both.push(b), refusals.length ? Promise.reject(refusals.shift()) : Promise.resolve(done)), answers(true, true).ask)).toBe(done);
    expect(both.at(-1)).toEqual({ codeRoot: "x", leadsTo: "/code/shop", shared: true });
    // A yes to sharing is for the folder that was named then: a link that leads to another one since asks again.
    const moved: unknown[] = [];
    const since = [leads("/code/shop"), shared(), leads("/code/other"), shared()];
    const a = answers(true, true, true, true);
    expect(await saveCodeFolder("x", (b) => (moved.push(b), since.length ? Promise.reject(since.shift()) : Promise.resolve(done)), a.ask)).toBe(done);
    expect(moved.slice(3)).toEqual([
      { codeRoot: "x", leadsTo: "/code/other" },
      { codeRoot: "x", leadsTo: "/code/other", shared: true },
    ]);
    expect(a.asked).toHaveLength(4);
    expect(await saveCodeFolder("x", () => Promise.reject(leads("/code/shop")), answers(false).ask)).toBe(false);
    await expect(saveCodeFolder("x", () => Promise.reject(leads("/code/shop")), answers(true, true).ask)).rejects.toThrow("conflict");
    const other = conflict({ detail: "busy" });
    expect(sharedNames(other)).toBeNull();
    await expect(saveCodeFolder(null, () => Promise.reject(other), answers().ask)).rejects.toBe(other);
  });
});

describe("what a card and the remove dialog say", () => {
  it("names the history that goes, and why one stays", () => {
    const h = { commits: 3, notPushed: 0, goes: true, state: "a" };
    expect(historyLine(h)).toBe("Its history goes too: 3 commits, all of them were pushed, as far as this repository knows.");
    expect(historyLine({ ...h, commits: 1 })).toBe("Its history goes too: 1 commit, which was pushed, as far as this repository knows.");
    expect(historyLine({ commits: 0, notPushed: 0, goes: true, state: null })).toBe("Its git history goes too; it has no commits yet.");
    expect(historyLine({ ...h, goes: false, why: "It holds code." })).toBe("Its git history stays. It holds code.");
  });

  it("says how many commits of a history that goes were never pushed", () => {
    const h = { commits: 12, notPushed: 3, goes: true, state: "a" };
    expect(historyLine(h)).toBe("Its history goes too: 12 commits, 3 of them were never pushed.");
    expect(historyLine({ ...h, notPushed: 1 })).toBe("Its history goes too: 12 commits, 1 of them was never pushed.");
    expect(historyLine({ ...h, notPushed: 12 })).toBe("Its history goes too: 12 commits, none of them was ever pushed.");
    expect(historyLine({ ...h, commits: 1, notPushed: 1 })).toBe("Its history goes too: 1 commit, which was never pushed.");
  });

  it("heads the code problem only for someone who can fix it", () => {
    expect(codeProblemText("The folder is gone.", true)).toBe("No code: The folder is gone.");
    expect(codeProblemText("Someone who runs the hub can fix it.", false)).toBe("Someone who runs the hub can fix it.");
  });
});

describe("a project without its code", () => {
  const off = "The code folder is not there any more.";

  it("the code panel says why, and names no path as not found", () => {
    expect(codePanelNote({ hasRoot: true }, null, false)).toBeNull();
    expect(codePanelNote({ hasRoot: false, off: "No code in this version." }, off, false)).toBe("No code in this version.");
    expect(codePanelNote({ hasRoot: false }, off, false)).toBe(off);
    expect(codePanelNote({ hasRoot: false }, null, false)).toBe(NO_CODE);
    expect(codePanelNote({ hasRoot: false }, off, true)).toBe("Code files are not part of this snapshot.");
    expect(notFoundPaths({ hasRoot: false, missing: ["src"] }, false)).toEqual([]);
    expect(notFoundPaths({ hasRoot: true, missing: ["src"] }, false)).toEqual(["src"]);
  });

  it("an empty landscape offers no start from the code, and says why", () => {
    const place = { main: true, catalog: false, mayEdit: true, mayImport: true, mayDraft: true, mayBmo: false, codeOff: off };
    expect(emptyCard(place)).toMatchObject({ code: false, hand: true, note: `dp cannot start from the code now. ${off}` });
  });
});
