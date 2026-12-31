/** What the page counts of the changes that it sends: how many so far, each as it is sent, by which the export dialog knows whether its report is out of date; and whether one waits for its answer, for which Reload waits. */

import { afterEach, expect, it, vi } from "vitest";

/** What this file uses of the page's requests. */
interface PageApi {
  changesSoFar(): number;
  changesOnTheirWay(): boolean;
  api: {
    state(): Promise<unknown>;
    updateElement(id: string, patch: { description: string }): Promise<unknown>;
    uploadAttachment(file: Blob, name: string): Promise<unknown>;
    exportMake(ask: { version: string }, signal: AbortSignal): Promise<unknown>;
    positions(key: string, positions: Record<string, { x: number; y: number }>, auto: boolean): Promise<unknown>;
  };
}
// By a path held in a variable: the page's modules are not written for the typecheck of the tests.
const module = "../../ui/src/api.js";
const { api, changesOnTheirWay, changesSoFar } = (await import(module)) as PageApi;

afterEach(() => vi.unstubAllGlobals());

/** A server that answers when the test says so. */
function server(): { answer: (status?: number) => Promise<void> } {
  const waiting: ((r: Response) => void)[] = [];
  vi.stubGlobal("fetch", () => new Promise<Response>((done) => waiting.push(done)));
  return {
    answer: async (status = 200) => {
      waiting.shift()!(new Response(JSON.stringify(status === 200 ? {} : { detail: "No." }), { status }));
      await new Promise((done) => setTimeout(done));
    },
  };
}

it("a change counts from the moment it is sent, also one that is refused later and the places that dP saves by itself; what is only read and an export do not", async () => {
  const { answer } = server();
  const before = changesSoFar();
  const sent = api.updateElement("web", { description: "Another text" });
  expect(changesSoFar()).toBe(before + 1);
  await answer();
  await sent;
  expect(changesSoFar()).toBe(before + 1);

  const refused = api.updateElement("web", { description: "One more" }).catch(() => "refused");
  await answer(422);
  expect(await refused).toBe("refused");
  expect(changesSoFar()).toBe(before + 2);

  const read = api.state();
  await answer();
  await read;
  const made = api.exportMake({ version: "main" }, new AbortController().signal);
  await answer();
  await made;
  expect(changesSoFar()).toBe(before + 2);

  // The server writes them into the model, and gives no page that was made before.
  const placed = api.positions("landscape", { web: { x: 1, y: 2 } }, true);
  expect(changesSoFar()).toBe(before + 3);
  await answer();
  await placed;
});

it("one is on its way until the server answered it, and none is after that, however many there were, refused ones and files too", async () => {
  const { answer } = server();
  expect(changesOnTheirWay()).toBe(false);
  for (const status of [200, 422, 200]) {
    const [one, two] = [1, 2].map((n) => api.updateElement("web", { description: `Text ${n}` }).catch(() => "refused"));
    expect(changesOnTheirWay()).toBe(true);
    await answer(status);
    await one;
    expect(changesOnTheirWay()).toBe(true);
    await answer(status);
    await two;
    expect(changesOnTheirWay()).toBe(false);
  }
  const file = api.uploadAttachment(new Blob(["Notes"]), "notes.txt");
  expect(changesOnTheirWay()).toBe(true);
  await answer();
  await file;
  expect(changesOnTheirWay()).toBe(false);
  const read = api.state();
  expect(changesOnTheirWay()).toBe(false);
  await answer();
  await read;
});
