/** The whole life of a draft that a person and their coding agent work in by turns, through the routes and the tools (Wave 36, DRF-03): one story step by step, and seeded random ones, in which every step is held against the files of the project, byte for byte, and not only against what dp answers. */

import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RUNS_KEPT } from "../../src/core/draftCopies.js";
import { LOCK_FOLDER } from "../../src/core/modelLock.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { isLayoutUnit } from "../../src/core/modelUnits.js";
import { Project } from "../../src/core/project.js";
import { errors } from "../../src/core/validate.js";
import { unitsInStep } from "../../src/core/visibleModel.js";
import { MOVED_ON } from "../../src/mcp/texts.js";
import type { AgentChangesResponse, ApplyPreviewResponse, RebaseChoice, RebasePreview, TakeOutResponse } from "../../src/shared/types.js";
import { versionIn } from "./agentProcessFixture.js";
import { change, element, filesOf, line, mainOf, place, remove, ROLES, versionOf, type Ops } from "./agentDraftFixture.js";
import { ok, tmpDir, type Client, type Res } from "./helpers.js";
import { allow, connect, deskOf, split, type ToolAnswer } from "./mcpFixture.js";
import { random } from "./visibleFixture.js";

const servers: { close: () => Promise<void> }[] = [];
beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return async () => {
    vi.unstubAllEnvs();
    for (const s of servers.splice(0)) await s.close();
  };
});

type Files = Record<string, string>;
const AS = { as: "every" };

/** The shop with nothing hidden from anybody: a person at dp's app, and an agent at `dp mcp`, which share nothing but the files. */
function world() {
  const at = place(
    undefined,
    [],
    ROLES.filter((r) => !r.cannotSee.length),
  );
  const { call, close } = connect(allow(deskOf(at.dir, AS)));
  servers.push({ close });
  const now = { id: "" };
  const version = (): Promise<string> => versionOf(at.person, now.id);
  return Object.assign(now, {
    ...at,
    draft: (): Client => at.person.at(`draft:${now.id}`),
    /** Every file of a draft by its path in it, its copy of main and its details too. */
    files: (id: string = now.id): Files => {
      const top = `architecture/drafts/${id}`;
      return Object.fromEntries(Object.entries(filesOf(at.dir)).flatMap(([f, text]) => (f === top || f.startsWith(`${top}/`) ? [[f.slice(top.length + 1), text]] : [])));
    },
    main: (): Files => mainOf(at.dir),
    project: (dir: string = path.join("drafts", now.id)): Project => new Project(at.dir, null, path.join(at.dir, "architecture", dir)),
    version,
    /** The agent sends a list for the draft as it reads it now, or for another version. */
    propose: async (operations: Ops, version?: string): Promise<ToolAnswer> =>
      call("propose_draft", { draft: now.id, version: version ?? versionIn((await call("get_plan", { draft: now.id })).text), operations }),
    call,
    look: async (run?: number): Promise<AgentChangesResponse> => ok(at.person.get(`/api/drafts/${now.id}/agent-changes${run === undefined ? "" : `?run=${run}`}`)),
    takeOut: async (run: number, ...keys: string[]): Promise<Res> => at.person.post(`/api/drafts/${now.id}/take-out`, { run, keys, version: await version() }),
    putBack: async (run: number): Promise<Res> => at.person.post(`/api/drafts/${now.id}/put-back`, { run, version: await version() }),
    preview: (choices: RebaseChoice[] = []): Promise<RebasePreview> => ok(at.person.post(`/api/drafts/${now.id}/rebase-preview`, { choices })),
  });
}

/** What a version says: its units but for where the boxes stand and how they look, and the records of its diagrams. */
const said = (p: Project): [string, unknown][] => [...unitsInStep(p)].filter(([, u]) => !isLayoutUnit(u) && !/^(?:vel|vrel|view)$/.test(u.t)).sort(([a], [b]) => (a < b ? -1 : 1));
/** The model files of a draft without its own details. */
const modelOnly = (files: Files): Files => Object.fromEntries(Object.entries(files).filter(([f]) => f !== "draft.json"));
/** The word of an agent in a draft's details. */
const markOf = (files: Files): unknown => JSON.parse(files["draft.json"] ?? "{}").agent;

describe("the life of a draft", () => {
  it("made by an agent, changed by turns, with changes taken out and brought back, updated, put back and applied: each step can be undone and done again, to the byte", async () => {
    const w = world();
    const start = w.main();
    /** Do it, then undo it and do it again: the draft's files are as before it, and as after it. The main model has no part in it. */
    const step = async (work: () => Promise<unknown>): Promise<Files> => {
      const [before, main] = [w.files(), w.main()];
      await work();
      const after = w.files();
      expect(after).not.toEqual(before);
      expect(await ok(w.draft().post("/api/undo"))).toEqual({ ok: true });
      expect(w.files()).toEqual(before);
      expect(await ok(w.draft().post("/api/redo"))).toEqual({ ok: true });
      expect(w.files()).toEqual(after);
      expect(w.main()).toEqual(main);
      return after;
    };
    const project = (): Project => w.project();
    const parts = () => buildIndex(project().workspace);
    const has = (id: string): boolean => parts().elements.has(id) || parts().relationships.has(id);
    const descriptionOf = (id: string): string => parts().el(id).description ?? "";

    // The agent makes it.
    const made = await w.call("propose_draft", {
      title: "Books",
      description: "As the shop grows",
      operations: [
        element("container", "Ledger", "shop", { ref: "$ledger", owner: "Team A" }),
        line("orders", "$ledger", "Books orders in"),
        change("web", { description: "Nicer", owner: "Team A" }),
        remove("payments"),
      ],
    });
    expect(made.isError, made.text).toBe(false);
    w.id = "books";
    expect(versionIn(made.text)).toBe(await w.version());
    expect(w.main()).toEqual(start);
    expect([has("ledger"), has("payments"), has("payments--bank"), descriptionOf("web")]).toEqual([true, false, false, "Nicer"]);

    // A person goes on: in something of the agent's, in something of their own, and in a decision.
    await step(() => ok(w.draft().patch("/api/elements/web", { owner: "Team B" })));
    await step(() => ok(w.draft().post("/api/elements", { kind: "component", name: "Pages", parentId: "ledger" })));
    const mine = await step(() => ok(w.draft().put("/api/decisions/0003", { title: "Order first, book later" })));

    // The agent again, and it is told no lie: what it read before is another draft by now.
    const late = await w.propose([change("web", { owner: "Team C" })], versionIn(made.text));
    expect([late.isError, split(late.text).outside.includes(MOVED_ON), w.files()]).toEqual([true, true, mine]);
    const again = await w.propose([remove("bank"), change("api", { description: "Faster" })]);
    expect(again.isError, again.text).toBe(false);
    expect((await w.look()).runs.map((r) => r.run)).toEqual([2, 1]);
    // What a person did before an agent changed the files is no step of the page's any more: the agent's change is taken out instead.
    expect(await ok(w.draft().post("/api/undo"))).toEqual({ ok: false });

    // One change out: of the web the description only, since the owner is the person's by now.
    await step(async () => {
      const r: TakeOutResponse = await ok(w.takeOut(1, "el:web"));
      expect(r.taken).toEqual(["el:web"]);
      expect(r.left.map((l) => l.key)).toEqual(["el:web"]);
    });
    expect([descriptionOf("web"), parts().el("web").properties?.["dp.owner"]]).toEqual(["", "Team B"]);

    // A removal back, with its lines, though the bank at the end of one is out by a later run: so that line stays out until the bank is back.
    await step(async () => expect((await ok(w.takeOut(1, "el:payments"))).taken).toEqual(["el:payments"]));
    expect([has("payments"), has("payments--keys"), has("payments--bank")]).toEqual([true, true, false]);
    await step(async () => expect((await ok(w.takeOut(2, "el:bank"))).taken).toEqual(["el:bank"]));
    expect([has("bank"), has("keys--bank")]).toEqual([true, true]);

    // Main goes on too, in something the draft changed and in something new, and the draft is updated.
    await ok(w.person.patch("/api/elements/web", { description: "From main" }));
    await ok(w.person.post("/api/elements", { kind: "person", name: "Auditor" }));
    const main = w.main();
    const updated = await step(async () => {
      const { rows } = await w.preview();
      await ok(w.person.post(`/api/drafts/${w.id}/rebase`, { choices: rows.map(({ key, of, options }) => ({ key, of, take: options.at(-1)!.take })) }));
    });
    expect([has("auditor"), has("ledger"), (await w.look(1)).updatedSince]).toEqual([true, true, true]);
    expect(updated["base/workspace.json"]).toBe(main["architecture/workspace.json"]);

    // Back to before the second run: what the draft was then, with its old copy of main, and the mark of the first run.
    const back = await step(() => ok(w.putBack(2)));
    expect(modelOnly(back)).toEqual(modelOnly(mine));
    expect(markOf(back)).toEqual(markOf(mine));
    expect(await ok(w.draft().post("/api/undo"))).toEqual({ ok: true });
    expect(w.files()).toEqual(updated);

    // Applied, as the preview showed it, and what main says then is what the draft said.
    const [saying, version] = [said(project()), await w.version()];
    const { of }: ApplyPreviewResponse = await ok(w.person.get(`/api/drafts/${w.id}/apply-preview`));
    await ok(w.person.post(`/api/drafts/${w.id}/apply`, { of }));
    const applied = w.main();
    expect(said(w.project(""))).toEqual(saying);
    expect([fs.existsSync(w.folder(w.id)), fs.existsSync(w.copies(w.id))]).toEqual([false, false]);
    for (let i = 0; i < 2; i++) {
      await ok(w.person.post("/api/undo"));
      expect([w.main(), w.files()]).toEqual([main, updated]);
      if (i) break;
      await ok(w.person.post("/api/redo"));
      expect(w.main()).toEqual(applied);
      expect(fs.existsSync(w.folder(w.id))).toBe(false);
    }

    // The draft that came back is the one the agent knew, but its copies went with the apply: the next change begins with one of its own.
    expect([await w.version(), (await w.look()).runs]).toEqual([version, []]);
    const last = await w.propose([change("ledger", { owner: "Team D" })], version);
    expect(last.isError, last.text).toBe(false);
    expect((await w.look()).runs).toMatchObject([{ run: 1, made: false }]);
    await ok(w.putBack(1));
    expect(modelOnly(w.files())).toEqual(modelOnly(updated));
    expect(w.main()).toEqual(main);
  });
});

it("a flow that lost a step with the agent's removal does not get it back when a person removed an end of that line since, and dp says so in place of doing nothing", async () => {
  const w = world();
  w.id = (await ok(w.person.post("/api/drafts", { title: "Steps" }))).id;
  const gone = await w.propose([remove("orders--vault")]);
  expect(gone.isError, gone.text).toBe(false);
  await ok(w.draft().delete("/api/elements/orders"));
  const before = w.files();

  const { take } = await ok(w.person.get(`/api/drafts/${w.id}/agent-changes?take=view:flow-unlock`));
  expect([take.taken, take.left.map((l: { key: string }) => l.key)]).toEqual([[], ["view:flow-unlock"]]);
  const r = await w.takeOut(1, "view:flow-unlock");
  expect([r.status, r.json().detail]).toEqual([422, "Nothing was changed. Something that it needs was removed since, so it cannot go back to how it was."]);
  expect(w.files()).toEqual(before);
});

// ------------------------------------------------------------------ random lives

/** A normal run; DP_LIFE_SEEDS, DP_LIFE_FROM and DP_LIFE_DRAFTS ask for other and more cases. */
const SEEDS = Number(process.env.DP_LIFE_SEEDS ?? 8);
const FROM = Number(process.env.DP_LIFE_FROM ?? 1);
/** How many drafts a project has, one after the other, and how many steps the life of one: most are short, and one in four is long. */
const DRAFTS = Number(process.env.DP_LIFE_DRAFTS ?? 5);
const stepsOf = (draft: number): number => (draft % 4 ? 5 : 14);

/** What the test itself keeps of a draft, to hold dp's own copies and history against. */
interface Kept {
  /** The files before each step that can be undone, and those that a redo gives. */
  undo: Files[];
  redo: Files[];
  /** The files before each run of the agent's, and as it left them. */
  runs: Map<number, Files>;
  left: Files | null;
}
const nothingKept = (): Kept => ({ undo: [], redo: [], runs: new Map(), left: null });

type Count = Record<string, number>;

/** Where dp said that it took a change out, and did nothing. */
const untrue: string[] = [];

/** The random lives of the drafts of one project. */
async function live(seed: number, count: Count): Promise<void> {
  const w = world();
  const next = random(seed);
  const n = (below: number): number => Math.floor(next() * below);
  const one = <T>(list: readonly T[]): T => list[n(list.length)]!;
  let kept = nothingKept();
  /** The files of the main model before each of its steps, and those of the draft that the step applied. */
  const mains: { main: Files; applied?: { id: string; files: Files } }[] = [];
  const trail = [`seed ${seed}`];
  let versions: string[] = [];
  const about = (): string => trail.join(", ");
  let words = 0;
  const word = (): string => `${++words} of ${seed}`;
  const tally = (what: string): void => void (count[what] = (count[what] ?? 0) + 1);

  const ids = (of: Project) => {
    const idx = buildIndex(of.workspace);
    const elements = [...idx.elements.keys()];
    return { elements, lines: [...idx.relationships.keys()], ofKind: (kind: string) => elements.filter((id) => idx.kindOf(id) === kind) };
  };
  const list = (of: Project): Ops => {
    const { elements, lines, ofKind } = ids(of);
    return Array.from({ length: 1 + n(3) }, () => {
      switch (n(8)) {
        case 0:
          return element("softwareSystem", `System ${word()}`);
        case 1:
          return element("container", `Container ${word()}`, one(ofKind("softwareSystem")));
        case 2:
          return element("component", `Component ${word()}`, one(ofKind("container")));
        case 3:
          return line(one(elements), one(elements), `Line ${word()}`);
        case 4:
          return change(one([...elements, ...lines]), { description: `Says ${word()}` });
        case 5:
          return change(one(elements), { owner: `Team ${word()}`, notes: `Note ${word()}` });
        case 6:
          return lines.length ? remove(one(lines)) : change(one(elements), { notes: "" });
        default:
          return remove(one(elements));
      }
    });
  };
  /** A person's change of a version, by a route that the page uses. */
  const personal = (at: Client, of: Project): Promise<Res> => {
    const { elements, lines, ofKind } = ids(of);
    switch (n(9)) {
      case 0:
        return at.patch(`/api/elements/${one(elements)}`, { description: `Mine ${word()}` });
      case 1:
        return at.patch(`/api/elements/${one(elements)}`, { name: `Named ${word()}` });
      case 2:
        return at.post("/api/elements", { kind: "component", name: `Mine ${word()}`, parentId: one(ofKind("container")) });
      case 3:
        return at.delete(`/api/elements/${one(elements)}`);
      case 4:
        return lines.length ? at.delete(`/api/relationships/${one(lines)}`) : at.post("/api/flows", { title: `Flow ${word()}` });
      case 5:
        return at.post(`/api/elements/${one(ofKind("component"))}/move`, { parentId: one(ofKind("container")) });
      case 6:
        return at.put(`/api/decisions/${one(of.decisions).id}`, { title: `Decided ${word()}` });
      case 7:
        return at.put("/api/styles/bank", { fill: `#11${String(10 + n(90))}33` });
      default:
        return at.post("/api/edits", { operations: list(of) });
    }
  };

  /** After a write of the draft that a person asked for: one step of its history. */
  const stepped = (before: Files): void => {
    kept.undo.push(before);
    kept.redo = [];
  };
  /** Nothing else is another than before: what dp refuses leaves no trace. */
  const refused = (before: Files, r: Res | { status: number; text: string }): void => {
    expect([404, 409, 422], `${about()}: ${r.text}`).toContain(r.status);
    expect(w.files(), about()).toEqual(before);
    tally("refused");
  };

  /** A person's change of the main model, which no draft notices. */
  const mainMoves = async (): Promise<void> => {
    const [main, draft] = [w.main(), w.files()];
    const r = await personal(w.person, w.project(""));
    expect(w.files(), about()).toEqual(draft);
    const same = JSON.stringify(w.main()) === JSON.stringify(main);
    if (r.status === 200 && !(same && "version" in r.json())) mains.push({ main });
    else expect(same, about()).toBe(true);
  };

  const again = async (): Promise<void> => {
    const before = w.files();
    const was = kept.redo.pop();
    expect(await ok(w.draft().post("/api/redo")), about()).toEqual({ ok: was !== undefined });
    expect(w.files(), about()).toEqual(was ?? before);
    if (was) kept.undo.push(before);
    if (was) tally("redo");
  };

  const steps: Record<string, [number, () => Promise<void>]> = {
    agent: [
      24,
      async () => {
        const [before, copies] = [w.files(), (await w.look()).runs.map((r) => r.run)];
        const answer = await w.propose(list(w.project()));
        if (answer.isError) return refused(before, { status: 422, text: answer.text });
        const [after, { runs }] = [w.files(), await w.look()];
        expect(versionIn(answer.text), about()).toBe(await w.version());
        if (JSON.stringify(before) === JSON.stringify(after))
          return void expect(
            runs.map((r) => r.run),
            about(),
          ).toEqual(copies);
        // It goes on with its last run while the draft is as it left it, and begins another as soon as anybody else changed it.
        const goesOn = kept.left !== null && JSON.stringify(modelOnly(kept.left)) === JSON.stringify(modelOnly(before));
        const [newest] = runs;
        expect([runs.length > copies.length || newest!.run !== copies[0], runs.every((r) => r.usable)], about()).toEqual([!goesOn, true]);
        if (!goesOn) kept.runs.set(newest!.run, before);
        // The page's own steps of before are gone, as after any change of the files by another program.
        kept = { ...kept, undo: [], redo: [], left: after };
        tally(goesOn ? "agent goes on" : "agent begins");
      },
    ],
    "agent with an old version": [
      3,
      async () => {
        const now = await w.version();
        const old = versions.filter((v) => v !== now);
        if (!old.length) return;
        const before = w.files();
        const { isError, text } = await w.propose([change(one(ids(w.project()).elements), { owner: word() })], one(old));
        expect([isError, text.includes(MOVED_ON)], about()).toEqual([true, true]);
        expect(w.files(), about()).toEqual(before);
      },
    ],
    person: [
      20,
      async () => {
        const before = w.files();
        const r = await personal(w.draft(), w.project());
        if (r.status !== 200) return refused(before, r);
        // A list that changes nothing is no step. An edit of the page that gives what was there, such as a move to where it is, is one.
        if ("version" in r.json() && JSON.stringify(w.files()) === JSON.stringify(before)) return;
        stepped(before);
        tally("person");
      },
    ],
    "boxes placed by the page": [
      4,
      async () => {
        // As when somebody opens the diagram: no step of anybody's, so an undo goes to before the last real one, and the agent goes on with its run.
        const of = w.project();
        const placed = new Set(of.workspace.views.systemLandscapeViews.flatMap((v) => (v.elements ?? []).flatMap((e) => (e.x === undefined ? [] : [e.id]))));
        const id = ids(of)
          .ofKind("softwareSystem")
          .find((x) => !placed.has(x));
        if (id === undefined) return;
        const as = JSON.stringify(modelOnly(w.files()));
        await ok(w.draft().put("/api/diagrams/landscape/positions?auto=true", { positions: { [id]: { x: 100 + n(900), y: 40 } } }));
        if (kept.left && JSON.stringify(modelOnly(kept.left)) === as) kept.left = w.files();
        tally("boxes placed by the page");
      },
    ],
    "take out": [
      18,
      async () => {
        const runs = (await w.look()).runs.filter((r) => r.usable);
        if (!runs.length) return;
        const { run } = one(runs);
        const { rows } = await w.look(run);
        if (!rows.length) return;
        const [{ key }, before] = [one(rows), w.files()];
        const { take } = await ok(w.person.get(`/api/drafts/${w.id}/agent-changes?run=${run}&take=${encodeURIComponent(key)}`));
        expect(w.files(), about()).toEqual(before);
        const r = await w.takeOut(run, key);
        if (r.status !== 200) {
          expect(take.taken, `${about()}: ${r.text}`).toEqual([]);
          return refused(before, r);
        }
        const { ok: _ok, version, ...done }: TakeOutResponse = r.json();
        expect(done, about()).toEqual(take); // what was shown before is what was done
        expect(version, about()).toBe(await w.version());
        const after = w.files();
        for (const f of new Set([...Object.keys(before), ...Object.keys(after)])) if (f === "draft.json" || f.startsWith("base")) expect(after[f], `${about()}: ${f}`).toBe(before[f]);
        if (JSON.stringify(after) === JSON.stringify(before)) untrue.push(`${about()}: ${key}`);
        stepped(before);
        tally(done.back.lines.length ? "take out, something comes back" : "take out");
      },
    ],
    "put back": [
      7,
      async () => {
        const runs = (await w.look()).runs.filter((r) => r.usable);
        if (!runs.length) return;
        const [{ run }, before] = [one(runs), w.files()];
        const r = await w.putBack(run);
        if (r.status !== 200) return refused(before, r);
        const [is, was] = [w.files(), kept.runs.get(run)!];
        expect(modelOnly(is), about()).toEqual(modelOnly(was));
        expect(markOf(is), about()).toEqual(markOf(was));
        stepped(before);
        tally("put back");
      },
    ],
    undo: [
      10,
      async () => {
        const before = w.files();
        const was = kept.undo.pop();
        expect(await ok(w.draft().post("/api/undo")), about()).toEqual({ ok: was !== undefined });
        expect(w.files(), about()).toEqual(was ?? before);
        if (was) kept.redo.push(before);
        if (was) tally("undo");
      },
    ],
    redo: [7, again],
    main: [7, mainMoves],
    update: [
      8,
      async () => {
        await mainMoves();
        const [before, main] = [w.files(), w.main()];
        let choices: RebaseChoice[] = [];
        for (let i = 0; i < 6; i++) {
          const { rows, open } = await w.preview(choices);
          if (!open) break;
          choices = rows.filter((r) => r.options.length).map(({ key, of, options, taken }) => ({ key, of, take: taken ?? one(options).take }));
        }
        const r = await w.person.post(`/api/drafts/${w.id}/rebase`, { choices });
        if (r.status !== 200) return refused(before, r);
        const after = w.files();
        for (const [f, text] of Object.entries(main))
          if (/^architecture\/(?:workspace\.json|designperspectives\.json|decisions\/)/.test(f)) expect(after[f.replace("architecture", "base")], `${about()}: ${f}`).toBe(text);
        stepped(before);
        tally("update");
      },
    ],
    apply: [
      4,
      async () => {
        const [main, draft, saying] = [w.main(), w.files(), said(w.project())];
        const { mainChanged } = await w.preview();
        const { of }: ApplyPreviewResponse = await ok(w.person.get(`/api/drafts/${w.id}/apply-preview`));
        const r = await w.person.post(`/api/drafts/${w.id}/apply`, { of });
        if (r.status !== 200) {
          expect(w.main(), about()).toEqual(main);
          return refused(draft, r);
        }
        expect([fs.existsSync(w.folder(w.id)), fs.existsSync(w.copies(w.id))], about()).toEqual([false, false]);
        if (!mainChanged) expect(said(w.project("")), about()).toEqual(saying);
        const after = w.main();
        await ok(w.person.post("/api/undo"));
        expect([w.main(), w.files()], about()).toEqual([main, draft]);
        await ok(w.person.post("/api/redo"));
        expect([w.main(), w.files()], about()).toEqual([after, {}]);
        await ok(w.person.post("/api/undo"));
        expect([w.main(), w.files()], about()).toEqual([main, draft]);
        expect((await w.look()).runs, about()).toEqual([]);
        kept = nothingKept();
        tally("apply");
      },
    ],
    "undo main": [
      3,
      async () => {
        const was = mains.pop();
        const draft = w.files();
        expect((await ok(w.person.post("/api/undo"))).ok, about()).toBe(was !== undefined);
        if (was) expect(w.main(), about()).toEqual(was.main);
        expect(w.files(), about()).toEqual(draft);
        if (!was?.applied) return;
        // It was the apply of an earlier draft, which is back. Nobody goes on with it here.
        const { id, files } = was.applied;
        expect(w.files(id), about()).toEqual(files);
        await ok(w.person.delete(`/api/drafts/${id}`));
        tally("an earlier apply undone");
      },
    ],
  };
  const all = Object.entries(steps).flatMap(([name, [weight, work]]) => Array.from({ length: weight }, () => [name, work] as const));

  const oneLife = async (steps: number): Promise<void> => {
    for (let i = 0; i < steps; i++) {
      const [name, work] = kept.redo.length && next() < 0.6 ? (["redo", again] as const) : one(all);
      trail.push(name);
      versions.push(await w.version());
      const main = w.main();
      await work();
      if (!["main", "undo main", "update"].includes(name)) expect(w.main(), about()).toEqual(main);
      // Whatever happened: no error of the model that was not there, no lock and nothing half done left, and never more copies than dp keeps.
      const p = w.project();
      expect(errors(p.workspace, p.sidecar, p.decisions), about()).toEqual([]);
      expect(fs.readdirSync(path.join(w.dir, LOCK_FOLDER)), about()).toEqual([".gitignore"]);
      const copies = fs.existsSync(w.copies(w.id)) ? fs.readdirSync(w.copies(w.id)) : [];
      expect([copies.filter((x) => !/^\d+$/.test(x)), copies.length <= RUNS_KEPT], about()).toEqual([[], true]);
      expect(Object.keys(filesOf(w.dir)).filter((f) => f.endsWith(".tmp")).length, about()).toBe(0);
    }
  };

  for (let i = 0; i < DRAFTS; i++) {
    const [title, main] = [`Books ${i}`, w.main()];
    trail.push(`draft ${i}`);
    const made = await w.call("propose_draft", { title, operations: [element("person", `Person ${word()}`), ...list(w.project(""))] });
    expect(w.main(), about()).toEqual(main);
    w.id = `books-${i}`;
    if (made.isError) {
      expect(w.files(), about()).toEqual({}); // a list that dp does not take makes no draft
      tally("no draft");
      continue;
    }
    // Before the first run the draft was a copy of main.
    const born = w.files();
    const base = Object.entries(born).flatMap(([f, text]) => (f === "base" || f.startsWith("base/") ? [[f, text] as const, ...(f === "base" ? [] : [[f.slice(5), text] as const])] : []));
    kept = { ...nothingKept(), runs: new Map([[1, { ...Object.fromEntries(base), "": "folder" }]]), left: born };
    versions = [];
    tally("lives");
    await oneLife(stepsOf(i));

    // It ends: applied, or discarded. Its copies go with it.
    const [before, files] = [w.main(), w.files()];
    const applied = n(2) ? await w.person.post(`/api/drafts/${w.id}/apply`, {}) : null;
    if (applied?.status === 200) {
      mains.push({ main: before, applied: { id: w.id, files } });
      tally("applied for good");
    } else {
      await ok(w.person.delete(`/api/drafts/${w.id}`));
      expect(w.main(), about()).toEqual(before);
    }
    expect([w.files(), fs.existsSync(w.copies(w.id))], about()).toEqual([{}, false]);
  }
}

describe("random lives of a draft", () => {
  it("hold against the files at every step", { timeout: 180_000 }, async () => {
    const count: Count = {};
    for (let seed = FROM; seed < FROM + SEEDS; seed++) await live(seed, count);
    // Each kind of step was taken often enough to say something.
    const often = ["agent begins", "agent goes on", "person", "take out", "take out, something comes back", "put back", "undo", "redo", "update", "apply", "applied for good", "refused"];
    if (SEEDS >= 8) expect(Object.fromEntries(often.map((k) => [k, (count[k] ?? 0) >= 3]))).toEqual(Object.fromEntries(often.map((k) => [k, true])));
  });

  it("never have a change that dp says it took out when it did nothing", () => {
    expect(untrue).toEqual([]);
  });
});
