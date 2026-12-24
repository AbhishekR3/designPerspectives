/** Who may do what with a design review (Wave 31): each permission refused by its name and nothing written then, `checklist` and `comment` apart from each other, whose name goes on what, a server that only shows, and the projects of a hub with the hub's notes. */

import { beforeEach, describe, expect, it } from "vitest";
import { READ_ONLY_SERVER } from "../../src/server/auth.js";
import { copyDemoHub, createHubApp } from "../../src/server/hub.js";
import { PROJECT_PERMISSIONS, type ProjectPermission } from "../../src/shared/permissions.js";
import type { ChecklistItem, DesignReviewResponse } from "../../src/shared/types.js";
import { Client, client, ok, tmpDir } from "./helpers.js";
import { at, filesIn, findingsOf, LOOP, patch, people, PROJECT, projectOf, refused, review, start, watched } from "./reviewFixture.js";

const CYCLE = "structure/cycle";
const allBut = (...without: ProjectPermission[]): ProjectPermission[] => PROJECT_PERMISSIONS.filter((p) => !without.includes(p));
const need = (permission: string): RegExp => new RegExp(`^You need \`${permission}\` here: `);

let dir: string;
beforeEach(() => {
  dir = projectOf(LOOP, { presets: { structure: true } });
});

/** What changes a review and needs `checklist`. */
const answering = (by: Client, made: DesignReviewResponse): [string, () => ReturnType<Client["post"]>][] => {
  const [answered, open] = made.rows.map((r) => r.item) as [ChecklistItem, ChecklistItem];
  return [
    ["start one", () => by.post("/api/reviews", { scope: PROJECT, list: true })],
    ["give a verdict", () => by.patch(`/api/checklist/${open.id}`, { verdict: "present" })],
    ["write a note", () => by.patch(`/api/checklist/${open.id}`, { answer: "Mine" })],
    ["skip a row", () => by.patch(`/api/checklist/${open.id}`, { status: "skipped" })],
    ["follow a row up", () => by.post(`/api/checklist/${answered.id}/follow-up`, { text: "Do it" })],
    ["delete it", () => by.delete(`/api/reviews/${made.review.id}`)],
  ];
};
const commenting = (by: Client, made: DesignReviewResponse, more: object = {}) => by.post(`/api/checklist/${made.rows[0]!.item.id}/comment`, { text: "Why?", kind: "question", ...more });

describe("the permissions", () => {
  it("without `checklist` nothing of a review can be changed, whatever else a person holds, and the refusal names it", async () => {
    const { ann, reader, most } = await people(dir, { ann: ["checklist"], reader: [], most: allBut("checklist") });
    const made = await start(ann, { list: true });
    await patch(ann, made.rows[0]!, { verdict: "present" });
    const { files } = await watched(dir, async () => {
      for (const by of [reader, most]) for (const [, act] of answering(by, made)) await refused(act(), 403, need("checklist"));
    });
    expect(files).toEqual([]);
  });

  it("without `comment` no row becomes a comment, whatever else a person holds, and the refusal names it", async () => {
    const { ann, reader, most } = await people(dir, { ann: ["checklist"], reader: [], most: allBut("comment") });
    const made = await start(ann, { list: true });
    await patch(ann, made.rows[0]!, { verdict: "present" });
    const { files } = await watched(dir, async () => {
      for (const by of [ann, reader, most]) await refused(commenting(by, made), 403, need("comment"));
    });
    expect(files).toEqual([]);
  });

  it("`checklist` alone starts, answers, follows up and deletes; `comment` alone turns an answered row into a comment", async () => {
    const { ann, ben } = await people(dir, { ann: ["checklist"], ben: ["comment"] });
    const made = await start(ann, { list: true });
    const [answered, open] = made.rows.map((r) => r.item) as [ChecklistItem, ChecklistItem];
    // Ben cannot make a row ready for a comment himself.
    await refused(commenting(ben, made), 422, /^Give the row a verdict first/);
    await patch(ann, answered, { verdict: "present", answer: "A does three jobs" });
    const { item, thread } = await ok(commenting(ben, made));
    expect([thread.author, item]).toEqual(["ben", expect.objectContaining({ comment: thread.id, verdict: "present", verdictBy: "ann", answer: "A does three jobs", answeredBy: "ann" })]);
    for (const [what, act] of answering(ann, made)) expect([what, (await act()).status]).toEqual([what, 200]);
    expect((await ann.get(`/api/reviews/${made.review.id}`)).status).toBe(404);
    expect(open.id).not.toBe(answered.id);
  });

  it("who may only open the project reads the choices and every review", async () => {
    const { ann, reader } = await people(dir, { ann: ["checklist"], reader: [] });
    const made = await start(ann, { scope: at("shop"), list: true });
    expect(await review(reader, made.review.id)).toEqual(await review(ann, made.review.id));
    expect(await ok(reader.get("/api/reviews/choices?scope=shop"))).toEqual(await ok(ann.get("/api/reviews/choices?scope=shop")));
    expect((await ok(reader.get("/api/checklist"))).reviews).toHaveLength(1);
  });

  it("who is not signed in reads and changes nothing", async () => {
    const { ann } = await people(dir, { ann: ["checklist", "comment"] });
    const made = await start(ann, { list: true });
    await patch(ann, made.rows[0]!, { verdict: "present" });
    const nobody = new Client("", {}, ann.app);
    const { files } = await watched(dir, async () => {
      for (const [what, act] of answering(nobody, made)) expect([what, (await act()).status]).toEqual([what, 401]);
      for (const r of [commenting(nobody, made), nobody.get("/api/reviews/choices"), nobody.get(`/api/reviews/${made.review.id}`)]) expect((await r).status).toBe(401);
    });
    expect(files).toEqual([]);
  });

  it("acknowledging the finding of a row still needs `edit`, and switching a rule on too", async () => {
    const { ann } = await people(dir, { ann: ["checklist", "comment"] });
    const [loop] = await findingsOf(ann, CYCLE);
    await start(ann, { findings: [loop!.id] });
    const { files } = await watched(dir, async () => {
      await refused(ann.post("/api/findings/acknowledge", { finding: loop!.id, reason: "Known." }), 403, need("edit"));
      await refused(ann.patch("/api/rules-settings", { presets: { data: true } }), 403, need("edit"));
    });
    expect(files).toEqual([]);
  });

  it("a review of a draft needs no permission to change the draft", async () => {
    const { ann, dora } = await people(dir, { ann: ["checklist", "comment"], dora: ["draft.create", "draft.edit"] });
    const { id } = await ok(dora.post("/api/drafts", { title: "Split A" }));
    const at = ann.at(`draft:${id}`);
    const made = await start(at, { list: true });
    expect(made.review.draft).toEqual({ id, title: "Split A" });
    await patch(at, made.rows[0]!, { verdict: "present" });
    expect((await commenting(at, made)).status).toBe(200);
    await refused(dora.at(`draft:${id}`).post("/api/reviews", { scope: PROJECT, list: true }), 403, need("checklist"));
  });
});

describe("whose name is on it", () => {
  it("signed in: the person's, whatever name a request sends", async () => {
    const { ann, ben } = await people(dir, { ann: ["checklist"], ben: ["checklist", "comment"] });
    const made = await start(ann, { list: true });
    expect([made.review.author, ...new Set(made.rows.map((r) => r.item.author))]).toEqual(["ann", "ann"]);
    const item = await patch(ben, made.rows[0]!, { verdict: "present", answer: "Seen", verdictBy: "ann", answeredBy: "ann" });
    expect(item).toMatchObject({ author: "ann", verdictBy: "ben", answeredBy: "ben" });
    expect((await ok(ben.post(`/api/checklist/${item.id}/follow-up`, { text: "Do it" }))).author).toBe("ben");
    expect((await ok(commenting(ben, made, { author: "ann" }))).thread.author).toBe("ben");
  });

  it("with sign-in off: a comment takes the name that is sent, as every comment does; the rest takes no name from a request", async () => {
    const c = client(dir);
    const made = await start(c, { list: true });
    const item = await patch(c, made.rows[0]!, { verdict: "present", verdictBy: "Mallory" });
    expect(item.verdictBy).toBe(made.review.author);
    expect((await ok(commenting(c, made, { author: "  Ann Lee " }))).thread.author).toBe("Ann Lee");
    await refused(c.post(`/api/checklist/${item.id}/follow-up`, { text: "Do it", author: "Mallory" }), 422, '"author" is not a field of this request.');
  });
});

describe("a server that only shows", () => {
  it.each([false, true])("shows reviews and refuses every change of one, with sign-in %s", async (signIn) => {
    const c = client(dir);
    const made = await start(c, { list: true });
    await patch(c, made.rows[0]!, { verdict: "present" });
    const before = await review(c, made.review.id);
    const by = signIn ? (await people(dir, { ann: PROJECT_PERMISSIONS }, { readOnly: true })).ann : client(dir, { readOnly: true });
    const { files } = await watched(dir, async () => {
      expect(await review(by, made.review.id)).toEqual(before);
      expect((await ok(by.get("/api/reviews/choices"))).list).toHaveLength(12);
      for (const [, act] of answering(by, made)) await refused(act(), 403, READ_ONLY_SERVER);
      await refused(commenting(by, made), 403, READ_ONLY_SERVER);
    });
    expect(files).toEqual([]);
  });
});

describe("the projects of a hub", () => {
  let hub: Client;
  let of: (id: string) => Client;
  beforeEach(() => {
    dir = tmpDir();
    copyDemoHub(dir);
    hub = new Client("", {}, createHubApp(dir).app);
    of = (id) => new Client("", {}, hub.app, { "X-DP-Project": id });
  });

  it("each has its own reviews: one of another project is not found, and its rows cannot be answered from there", async () => {
    const [payments, onboarding] = [of("payments"), of("onboarding")];
    const reviews = async (p: Client) => (await ok(p.get("/api/checklist"))).reviews;
    const before = await reviews(onboarding);
    await reviews(payments); // the first look at a project brings its copies of the catalog up to date
    const { answer: made, files } = await watched(dir, () => start(payments, { list: true }));
    expect(files).toHaveLength(12);
    const folders = new Set(files.map((f) => f.slice(2).split("/architecture/")[0]));
    expect(folders.size).toBe(1);
    expect((await reviews(payments)).map((r: { id: string }) => r.id)).toContain(made.review.id);
    expect(await reviews(onboarding)).toEqual(before);
    const { files: none } = await watched(dir, async () => {
      for (const p of [onboarding, of("catalog")]) {
        for (const r of [p.get(`/api/reviews/${made.review.id}`), p.delete(`/api/reviews/${made.review.id}`), p.patch(`/api/checklist/${made.rows[0]!.item.id}`, { verdict: "present" })])
          await refused(r, 404, /no longer exists/);
      }
    });
    expect(none).toEqual([]);
  });

  it("the hub's notes can be picked in every project, and a project's own note stands for the hub's of the same address", async () => {
    await ok(hub.post("/api/hub/reference", { title: "Shared", slug: "same", kind: "anti-pattern", signs: "- From the hub" }));
    await ok(hub.post("/api/hub/reference", { title: "Hub only", slug: "hub-only", kind: "pattern", signs: "- Look at the hub" }));
    const payments = of("payments");
    await ok(payments.post("/api/reference", { title: "Mine", slug: "same", kind: "anti-pattern", signs: "- From the project" }));
    const noteOf = async (p: Client) => (await ok(p.get("/api/reviews/choices"))).notes.map((n: { slug: string; title: string; scope: string }) => [n.slug, n.title, n.scope]);
    expect(await noteOf(payments)).toEqual(
      expect.arrayContaining([
        ["same", "Mine", "project"],
        ["hub-only", "Hub only", "hub"],
      ]),
    );
    expect((await noteOf(payments)).filter(([slug]: string[]) => slug === "same")).toHaveLength(1);
    expect(await noteOf(of("onboarding"))).toEqual(expect.arrayContaining([["same", "Shared", "hub"]]));

    const made = await start(payments, { notes: ["same", "hub-only"] });
    expect(made.rows.map(({ item, look, note }) => [item.text, look, note])).toEqual([
      ["Mine", "- From the project", { slug: "same", scope: "project" }],
      ["Missing where it would help: Hub only", "- Look at the hub", { slug: "hub-only", scope: "hub" }],
    ]);
    expect((await start(of("onboarding"), { notes: ["same"] })).rows[0]?.item.text).toBe("Shared");
  });

  it("without a project no review is started", async () => {
    const before = filesIn(dir);
    expect((await hub.post("/api/reviews", { scope: PROJECT, list: true })).status).toBeGreaterThanOrEqual(400);
    expect(filesIn(dir)).toEqual(before);
  });
});
