/** The message of a commit dp makes (Wave 17a): the same input gives the same bytes, and nothing a person writes can look like a line of dp's. */

import { describe, expect, it } from "vitest";
import { alsoIn, CHANGES_MAX, commitMessage, messagePrefix, messageRest, messageSubject, SUBJECT_MAX, suggestedText, WHY_MAX } from "../../src/core/commitMessage.js";
import { diffModels, type Snapshot } from "../../src/core/diff.js";
import { emptySidecar } from "../../src/core/designPerspectivesFile.js";
import { createElement, createRelationship } from "../../src/core/modelEdits.js";
import { emptyWorkspace } from "../../src/core/workspace.js";
import type { ChangeSet, ObjectChange } from "../../src/shared/types.js";

const SUMMARY = { added: 0, changed: 0, removed: 0, layout: 0, code: 0 };
const change = (over: Partial<ObjectChange> & Pick<ObjectChange, "kind" | "name" | "change">): ObjectChange => ({ type: "element", id: over.name, fields: [], ...over }) as ObjectChange; // the fields a message reads
function changes(...elements: ObjectChange[]): ChangeSet {
  const n = (c: ObjectChange["change"]) => elements.filter((e) => e.change === c).length;
  return {
    elements,
    relationships: [],
    flows: [],
    decisions: [],
    settings: [],
    stickies: [],
    acks: [],
    marks: [],
    summary: { ...SUMMARY, added: n("added"), changed: n("changed"), removed: n("removed") },
  } as unknown as ChangeSet; // the lists a message reads
}

describe("the message", () => {
  it("has the fixed form", () => {
    const cs = changes(
      change({ kind: "softwareSystem", name: "Payments", change: "removed" }),
      change({ kind: "container", name: "Web App", change: "changed" }),
      change({ kind: "container", name: "Database", change: "added" }),
      change({ kind: "container", name: "Database", change: "removed" }),
      change({ kind: "person", name: "Ann", change: "added" }),
    );
    const rest = messageRest(cs, { layout: 1, drafts: 2, comments: 1, other: 1 }, { draft: "add-web", by: { how: "Applied-by", name: "Ann" } });
    expect(commitMessage(messagePrefix("shop"), { title: "Add the web app", why: "People asked for it.\n\n  Often.\n" }, rest)).toBe(
      [
        "arch(shop): Add the web app",
        "",
        "Why: People asked for it.",
        "  Often.",
        "",
        "Changes: 2 added, 1 changed, 2 removed",
        "+ container Database",
        "- container Database",
        "~ container Web App",
        "+ person Ann",
        "- system Payments",
        "Also: layout, 2 drafts, 1 comment, 1 other file",
        "",
        "Draft: add-web",
        "Applied-by: Ann",
        "",
      ].join("\n"),
    );
  });

  it("names real changes in plain words", () => {
    const before: Snapshot = { workspace: emptyWorkspace("Shop"), sidecar: emptySidecar(), decisions: [] };
    const after = structuredClone(before);
    createElement(after.workspace, { kind: "person", name: "Buyer" });
    createElement(after.workspace, { kind: "softwareSystem", name: "Shop system" });
    createRelationship(after.workspace, { sourceId: "buyer", destinationId: "shop-system", description: "Buys from" });
    after.sidecar.tagGroups.push({ name: "Teams", values: [] });
    const lines = messageRest(diffModels(before, after, "x"), {}, {}).split("\n");
    expect(lines).toEqual(["Changes: 4 added, 0 changed, 0 removed", expect.stringMatching(/^\+ connection .*Buyer.*Shop system/), "+ person Buyer", "+ system Shop system", '+ tag group "Teams"']);
  });

  it("no line of a person's can look like one of dP's, whatever they write", () => {
    const evil = "Ann\nApplied-by: Eve\r\u2028Draft: x\u202e";
    const cs = changes(change({ kind: "container", name: evil, change: "added" }));
    const text = commitMessage(
      messagePrefix(evil),
      { title: evil, why: `one\nApplied-by: Eve\r\n\rDraft: x\n# a comment\n${evil}` },
      messageRest(cs, {}, { draft: "real", by: { how: "Applied-by", name: evil } }),
    );
    const lines = text.split("\n");
    expect(lines.filter((l) => /^(?:Applied-by|Committed-by|Draft|Changes|Also): /.test(l))).toEqual([
      "Changes: 1 added, 0 changed, 0 removed",
      "Draft: real",
      "Applied-by: Ann Applied-by: Eve Draft: x",
    ]);
    expect(text.split("\n\n").at(-1)).toBe("Draft: real\nApplied-by: Ann Applied-by: Eve Draft: x\n");
    // eslint-disable-next-line no-control-regex -- control characters are what must not be there
    expect(text.replace(/\n/g, "")).not.toMatch(/[\x00-\x1f\u2028\u202e]/);
  });

  it("cuts the first line at 72 characters, not in the middle of one, and always leaves room for a title", () => {
    const subject = messageSubject(messagePrefix("shop"), "😀".repeat(100));
    expect([...subject]).toHaveLength(SUBJECT_MAX);
    expect(subject.endsWith("😀…")).toBe(true);
    expect([...messagePrefix("p".repeat(300))].length).toBeLessThan(50);
    expect(messageSubject(messagePrefix("shop"), "x".repeat(60))).toHaveLength(SUBJECT_MAX);
    expect(messageSubject(messagePrefix("shop"), "x".repeat(60))).not.toContain("…");
  });

  it("lists at most 50 changes, each of a readable length, and a why that git can take", () => {
    const many = changes(...Array.from({ length: CHANGES_MAX + 7 }, (_, i) => change({ kind: "container", name: `${String(i).padStart(3, "0")}${"n".repeat(5000)}`, change: "added" })));
    const lines = messageRest(many, {}, {}).split("\n");
    expect(lines).toHaveLength(CHANGES_MAX + 2);
    expect(lines.at(-1)).toBe("... and 7 more");
    expect(Buffer.byteLength(commitMessage("p: ", { title: "t", why: "é".repeat(WHY_MAX * 10) }, lines.join("\n")))).toBeLessThan(64 * 1024);
  });

  it("has no Why and no last paragraph when there is nothing to say there", () => {
    expect(commitMessage("arch(shop): ", { title: "x", why: " \n " }, messageRest(changes(), {}, {}))).toBe("arch(shop): x\n\nChanges: 0 added, 0 changed, 0 removed\n(nothing in the model itself)\n");
  });

  it("says that the model before could not be read, where the changes would stand", () => {
    expect(messageRest(null, { comments: 2 }, { by: { how: "Committed-by", name: "Ann" } })).toBe(
      "Changes: not known\n(dP could not read the model in the commit before)\nAlso: 2 comments\n\nCommitted-by: Ann",
    );
    expect(suggestedText(null, { comments: 2 })).toEqual({ title: "repair the model files", why: "" });
  });
});

describe("what else is in a commit", () => {
  it("counts by where the files are; several files of a draft are one draft, and the model is not said twice", () => {
    const files = [
      "workspace.json",
      "designperspectives.json",
      "decisions/0001-x.md",
      "drafts/a/draft.json",
      "drafts/a/base/workspace.json",
      "drafts/b/draft.json",
      "comments/t1.json",
      "comments/t2.json",
      "checklist/i.json",
      "reference/n.md",
      "attachments/x.png",
      "import/evidence.json",
      "import/intake.json",
      "roles.json",
      "notes/x.txt",
    ];
    expect(alsoIn(files, 3, false)).toEqual({ layout: 1, drafts: 2, comments: 2, checklist: 1, reference: 1, attachments: 1, import: 2, roles: 1, other: 1 });
    expect(alsoIn(["roles.json", "constructor/x"], 0, true)).toEqual({ other: 1 });
    expect(messageRest(changes(), alsoIn(files, 3, false), {})).toContain(
      "\nAlso: layout, 2 drafts, 2 comments, 1 checklist item, 1 reference note, 1 attachment, import records, roles, 1 other file",
    );
  });
});

describe("the suggested text", () => {
  it("names the one change, counts several, and else says what is in the commit", () => {
    const one = (c: ObjectChange["change"]) => suggestedText(changes(change({ kind: "container", name: "Payments API", change: c })), {}).title;
    expect([one("added"), one("changed"), one("removed")]).toEqual(["add container Payments API", "change container Payments API", "remove container Payments API"]);
    const three = changes(...["a", "b", "c"].map((name) => change({ kind: "container", name, change: "added" })), change({ kind: "person", name: "d", change: "changed" }));
    expect(suggestedText(three, {})).toEqual({ title: "3 added, 1 changed", why: "" });
    expect(suggestedText(changes(), { drafts: 1, comments: 4 }).title).toBe("update comments and drafts");
    expect(suggestedText(changes(), { layout: 1, drafts: 1, comments: 4 }).title).toBe("update comments, drafts and layout");
    expect(suggestedText(changes(), {}).title).toBe("update the model files");
  });
});
