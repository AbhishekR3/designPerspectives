/** The names of a model in the answers of `dp mcp` (Wave 36, PRO-12): what is called "session" or "token" is no key with a secret value, so its rows are whole in every answer, and a real secret beside them or behind such a name is still masked. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONTRACT_KEY } from "../../src/core/contractData.js";
import { createDecision } from "../../src/core/decisions.js";
import { createFlow, updateFlow } from "../../src/core/flows.js";
import { createElement, createRelationship, updateElement, updateRelationship } from "../../src/core/modelEdits.js";
import { initProject, Project } from "../../src/core/project.js";
import { addSticky } from "../../src/core/stickies.js";
import type { ToolName } from "../../src/mcp/texts.js";
import { openApi, put, write } from "./contractFixture.js";
import { client, ok, tmpDir } from "./helpers.js";
import { allow, connect, deskOf, type ToolAnswer } from "./mcpFixture.js";

const servers: { close: () => Promise<void> }[] = [];
beforeEach(() => {
  vi.stubEnv("XDG_CONFIG_HOME", tmpDir());
  return async () => {
    vi.unstubAllEnvs();
    for (const s of servers.splice(0)) await s.close();
  };
});

const LINE = "web-session--session-cache";
const DRAFT = "Session tokens";
/** What a person wrote into the description of the cache, and how an answer has it. */
const SECRET = "hunter2hunter2";
const MASKED = 'password = "•••"';

/**
 * A login service in which everything is called "session" or "token": the parts, with notes, data, a contract, steps and code, a flow, two
 * decisions, a reference note, a comment, and the draft "Session tokens", which adds a part and a relationship.
 */
async function sessions(more?: Parameters<Project["edit"]>[0]): Promise<string> {
  const dir = tmpDir();
  write(dir, "api/session.json", openApi({ "POST /session": { id: "string" } }));
  write(dir, "src/session.ts", "export function sessionUser(id: string): string {\n  return id;\n}\n");
  for (const name of ["one", "two"]) write(dir, `src/${name}.example.env`, "SESSION_SECRET=\n");
  initProject(dir, { name: "Login" });
  const project = new Project(dir);
  project.edit((ws, sc, decisions) => {
    const container = (name: string, description: string, technology = ""): string => createElement(ws, { kind: "container", parentId: "login", name, description, technology });
    createElement(ws, { kind: "person", name: "Token holder", description: "Holds one" });
    createElement(ws, { kind: "softwareSystem", name: "Login", description: "Lets people in" });
    container("Web session", "Shows the pages");
    container("Session cache", `Keeps who is signed in. password = "${SECRET}"`, "Redis");
    container("Token store", "Keeps the tokens");
    container("Login session", "What one person has open");
    createElement(ws, { kind: "component", parentId: "session-cache", name: "Session reader", description: "Finds one" });
    updateElement(ws, sc, "session-reader", { codePaths: ["src/session.ts"] });
    updateElement(ws, sc, "session-cache", {
      owner: "Token team",
      notes: "Session keys end after a day.",
      data: [
        { name: "Sessions", kind: "table", description: "One row for each login" },
        { name: "Tokens", kind: "table", description: "One row for each token" },
      ],
      codePaths: ["src/session.ts"],
      keyCode: [{ path: "src/session.ts", name: "sessionUser", line: 1, note: "Start here" }],
    });
    for (const [sourceId, destinationId, description] of [
      ["token-holder", "web-session", "Signs in at"],
      ["web-session", "session-cache", "Looks people up in"],
      ["web-session", "login-session", "Opens"],
      ["session-cache", "token-store", "Asks for tokens"],
    ] as const)
      createRelationship(ws, { sourceId, destinationId, description });
    updateRelationship(ws, LINE, {
      dataAccess: [
        { asset: "Sessions", ops: "CR" },
        { asset: "Tokens", ops: "R" },
      ],
      endpoints: [{ method: "POST", path: "/session" }],
      notes: "Never twice.",
      stages: [{ name: "Token", description: "Reads it", elementId: "session-reader" }, { name: "Session", description: "Finds it", elementId: "session-reader" }, { name: "Send" }],
    });
    updateFlow(ws, createFlow(ws, "Start a session"), {
      steps: ["token-holder--web-session", LINE, "session-cache--token-store"].map((relationshipId) => ({ relationshipId, description: "Goes on" })),
    });
    addSticky(ws, "containers-login", { text: "Draw the cache first", x: 1, y: 1 });
    const decide = (title: string, rest: object): string =>
      createDecision(decisions, { title, status: "accepted", date: "2026-12-01", decision: "We do it.", ...rest }, { characteristics: ["Session"] });
    decide("One token for each session", { affects: ["session-cache"] });
    decide("Session tokens end", {
      affects: [LINE, "session-cache"],
      supersedes: ["0001"],
      impacts: ["Session:+1"],
      alternatives: [{ name: "Endless session", whyNot: "Nobody ends it." }],
      links: [{ kind: "code", title: "Session code", target: "src/session.ts", lines: { from: 1, to: 3 } }],
    });
  });
  put(dir, LINE, CONTRACT_KEY, [{ kind: "openapi", file: "api/session.json", direction: "response" }]);
  if (more) new Project(dir).edit(more);

  const person = client(dir);
  await ok(person.post("/api/reference", { slug: "session-tokens", title: "Session tokens", kind: "principle", summary: "A session token ends." }));
  await ok(person.post("/api/comments", { kind: "question", target: { type: "element", id: "session-cache" }, text: "Does a session end?", author: "Ann" }));
  const { id } = await ok(person.post("/api/drafts", { title: DRAFT }));
  const draft = person.at(`draft:${id}`);
  await ok(draft.post("/api/elements", { kind: "container", name: "Token cleaner", parentId: "login", description: "Ends old tokens" }));
  await ok(draft.patch("/api/elements/token-cleaner", { codePaths: ["src/token.ts"] }));
  await ok(draft.patch("/api/elements/token-store", { codePaths: ["src/session.ts"] }));
  await ok(draft.post("/api/relationships", { sourceId: "token-cleaner", destinationId: "token-store", description: "Ends tokens in", technology: "HTTPS" }));
  await ok(draft.post("/api/decisions", { title: "Clean the token store", affects: ["token-store"], status: "proposed", date: "2026-12-02" }));
  return dir;
}

/** An agent on this folder, which keeps every answer it got. */
function agentOn(dir: string) {
  const { call, close } = connect(allow(deskOf(dir)));
  servers.push({ close });
  const answers: string[] = [];
  const ask = async (name: ToolName, args: object, isError = false): Promise<string> => {
    const answer: ToolAnswer = await call(name, args);
    expect(answer.isError, `${name} ${JSON.stringify(args)}\n${answer.text}`).toBe(isError);
    answers.push(answer.text);
    return answer.text;
  };
  /** The rows in which something is masked that is not the secret of the description. */
  const cut = (): string[] => answers.flatMap((text) => text.replaceAll(MASKED, "").split("\n")).filter((row) => row.includes("•••"));
  return { answers, ask, cut };
}

/** Each thing that `get_context` can be asked about. */
const EACH_ID = [
  ...["login", "token-holder", "web-session", "session-cache", "session-reader", "token-store", "login-session", LINE, "0001", "0002"],
  ...["landscape", "context-login", "containers-login", "components-session-cache", "code-session-reader", `connector-${LINE}`],
];

describe("a model whose things are called session and token", () => {
  it("is whole in the answers of every tool, and a secret in one of its texts is not", async () => {
    const { answers, ask, cut } = agentOn(await sessions());
    for (const where of [{}, { draft: DRAFT }]) {
      for (const query of ["session", "token cache"]) await ask("search", { query, limit: 50, ...where });
      for (const id of EACH_ID) await ask("get_context", { id, ...where });
      for (const file of ["src/session.ts", "api/session.json"]) await ask("get_context", { file, ...where });
      for (const tool of ["get_context", "get_plan", "check"] as const) await ask(tool, where);
    }
    await ask("get_context", { id: "0003", draft: DRAFT });
    await ask("get_plan", { draft: "No such session" }, true);
    const [, version] = /The version of the draft is `([^`]+)`/.exec(await ask("get_plan", { draft: DRAFT })) ?? [];
    const operations = [
      { op: "add_element", kind: "container", parent: "login", name: "Session log", ref: "$log" },
      { op: "add_relationship", from: "session-cache", to: "$log", description: "Writes sessions to" },
      { op: "change", id: "token-store", set: { owner: "Token team" } },
      { op: "remove", id: LINE },
    ];
    await ask("propose_draft", { draft: DRAFT, version, operations });

    expect(cut()).toEqual([]);
    const all = answers.join("\n");
    expect(all).not.toContain(SECRET);
    // Where it is described: as itself, as what a part is in, as an end, in a diagram, in the overview, and in a search.
    expect(answers.filter((text) => text.includes(MASKED)).length).toBeGreaterThan(10);
    for (const row of [
      "Container session-cache (Session cache)\n  in Login (login)\n",
      `Relationship ${LINE} (Web session → Session cache)\n`,
      "Reference note session-tokens (Session tokens)\n",
      "Decision 0002 (Session tokens end)\n",
      "src/session.ts, lines 1 to 3 (sessionUser)\n",
      // An empty value at the end of a found line: the next row is not taken for it.
      "src/one.example.env, line 1\n  line 1: `SESSION_SECRET=`\nsrc/two.example.env, line 1\n  line 1: `SESSION_SECRET=`\n",
      "session-tokens (Session tokens)\n",
      "0002 (Session tokens end)\n  status: accepted\n",
      "  replaces: 0001 (One token for each session)\n",
      "  expected impact: Session +1\n",
      "- Session code, src/session.ts, lines 1 to 3\n",
      "  ID: token-cleaner\n",
      'Object: container session-cache "Session cache"\n',
      'Key code: src/session.ts, sessionUser (line 1) "Start here"\n',
      '- table "Sessions", One row for each login\n',
      "- Endless session, Nobody ends it.\n",
      '- container login-session "Login session", What one person has open\n',
      ' (its steps in session-reader are "Token"; "Session")',
      ' (its steps in session-cache are "Token" by session-reader, "Session" by session-reader)',
      '- "Token", Reads it\n',
      `  used by container web-session "Web session" over ${LINE} (POST /session)\n`,
      `  container web-session "Web session" over ${LINE} (creates and reads)\n`,
      `### Note on relationship ${LINE} "Web session → Session cache" "Looks people up in"\nNever twice.\n`,
      '- "Web session" -> "Session cache" "Looks people up in" ',
      '- component session-reader "Session reader", in container session-cache "Session cache", in system login "Login", code path src/session.ts\n',
      'to container session-cache "Session cache" (OpenAPI file api/session.json, response)\n',
    ])
      expect(all).toContain(row);
  });

  it("is so for a name of one word, a tag and a feature flag too, in what is said of one thing", async () => {
    const dir = await sessions((ws, sc) => {
      sc.tagGroups.push({ name: "Auth token", values: [{ name: "Opaque", color: "#aabbcc" }] });
      updateElement(ws, sc, "token-holder", { name: "Token" });
      updateElement(ws, sc, "session-cache", { tags: { "Auth token": "Opaque" } });
      updateRelationship(ws, LINE, { condition: { flag: "session-v2", value: "on", text: "for all people" } });
    });
    const { answers, ask, cut } = agentOn(dir);
    for (const id of EACH_ID) await ask("get_context", { id });
    expect(cut()).toEqual([]);
    const all = answers.join("\n");
    for (const row of [
      '- person token-holder "Token", Holds one\n',
      '- person token-holder "Token" (outside the scope), Holds one\n',
      'Tags: Auth token "Opaque"\n',
      '; tags Auth token "Opaque"; code src/session.ts)\n',
      ' when "session-v2 is on; for all people" ',
      'Condition: "session-v2 is on; for all people"\n',
      '  condition: "session-v2 is on; for all people"\n',
    ])
      expect(all).toContain(row);
  });

  it("masks a short value that a person kept behind such a name, in every answer, and leaves plain words", async () => {
    // Each place has its own, so that a failure names the place.
    const kept: string[] = [];
    const value = (place: string): string => {
      kept.push(`8sk${kept.length}x9${place}`);
      return kept.at(-1) ?? "";
    };
    const [tagOfKey, tagOfToken, flag] = [value("tag"), value("tagtoken"), value("")];
    const dir = await sessions((ws, sc, decisions) => {
      const named = (...names: string[]): { name: string; color: string }[] => names.map((name) => ({ name, color: "#aabbcc" }));
      sc.tagGroups.push({ name: "API key", values: named(tagOfKey) }, { name: "Auth token", values: named("Opaque", tagOfToken) });
      const container = (name: string, description: string): string => createElement(ws, { kind: "container", parentId: "login", name, description });
      container("API key", value("element"));
      container("Token", `The old one is ${value("sentence")}, and it issues OAuth2.0 tokens for single-sign-on at /v1/token2.`);
      updateElement(ws, sc, "session-cache", { tags: { "API key": tagOfKey, "Auth token": "Opaque" } });
      updateElement(ws, sc, "token-store", {
        tags: { "Auth token": tagOfToken },
        data: [
          { name: "Tokens", kind: "table", description: value("data") },
          { name: "Session keys", kind: "table", description: "SHA-256 of each one" },
        ],
        keyCode: [{ path: "src/session.ts", name: "sessionToken", note: value("keycode") }],
        codePaths: ["src/session.ts"],
      });
      createRelationship(ws, { sourceId: "web-session", destinationId: "api-key", description: value("line") });
      updateRelationship(ws, LINE, { condition: { flag: "auth-token", value: flag, text: "for all people" }, stages: [{ name: "Token", description: value("stage"), elementId: "session-reader" }] });
      createDecision(
        decisions,
        {
          title: "Rotate them",
          status: "accepted",
          date: "2026-12-01",
          decision: "We do it.",
          affects: ["session-cache"],
          alternatives: [
            { name: "Session token", whyNot: value("alternative") },
            { name: "Session cookie", whyNot: "It is too large." },
          ],
          links: [{ kind: "code", title: "Token", target: "src/session.ts", note: value("link") }],
        },
        { characteristics: ["Session"] },
      );
    });
    const person = client(dir);
    const { id } = await ok(person.post("/api/drafts", { title: "Login token", description: value("draft") }));
    const draft = person.at(`draft:${id}`);
    await ok(draft.post("/api/elements", { kind: "container", name: "New token", parentId: "login", description: value("new") }));
    await ok(draft.post("/api/relationships", { sourceId: "web-session", destinationId: "new-token", description: value("connect"), technology: "OAuth2.0" }));
    await ok(draft.patch("/api/elements/api-key", { description: value("changed") }));
    await ok(draft.patch("/api/elements/web-session", { tags: { "API key": tagOfKey, "Auth token": "Opaque" } }));

    const { answers, ask } = agentOn(dir);
    for (const where of [{}, { draft: "Login token" }]) {
      for (const query of ["token", "session", "key", "8sk", ...kept]) await ask("search", { query, limit: 50, ...where });
      for (const thing of [...EACH_ID, "0003", "api-key", "token", "web-session--api-key"]) await ask("get_context", { id: thing, ...where });
      await ask("get_context", { file: "src/session.ts", ...where });
      for (const tool of ["get_context", "get_plan", "check"] as const) await ask(tool, where);
    }
    const [, version] = /The version of the draft is `([^`]+)`/.exec(await ask("get_plan", { draft: "Login token" })) ?? [];
    await ask("propose_draft", {
      draft: "Login token",
      version,
      operations: [
        { op: "add_relationship", from: "new-token", to: "api-key", description: value("proposed") },
        { op: "remove", id: "token" },
      ],
    });

    const all = answers.join("\n");
    expect(kept.filter((x) => all.includes(x))).toEqual([]);
    for (const row of [
      'Tags: API key "•••", Auth token "Opaque"\n',
      '; tags API key "•••", Auth token "Opaque"; code src/session.ts)\n',
      '  condition: "auth-token is •••; for all people"\n',
      '- container api-key "API key", •••\n',
      "Container api-key (API key)\n  in Login (login)\n  •••\n",
      '- container token "Token", The old one is ••• and it issues OAuth2.0 tokens for single-sign-on at /v1/token2.\n',
      '- table "Tokens", •••\n- table "Session keys", SHA-256 of each one\n',
      'Key code: src/session.ts, sessionToken "•••"\n',
      '- "Token", •••\n',
      "- Session token, •••\n- Session cookie, It is too large.\n",
      "- Session token\n  Why not: •••\n- Session cookie\n  Why not: It is too large.\n",
      "login-token (Login token)\n  •••\n",
      "[Connect] Connect Web session → New token: ••• [OAuth2.0]\n",
      "  Description: ••• → •••\n",
      '  Tags: {} → {"API key":"•••","Auth token":"Opaque"}\n',
      "Container token-store (Token store)\n  in Login (login)\n  Keeps the tokens\n",
    ])
      expect(all).toContain(row);
  });

  it("masks a secret of several words or lines behind such a name, and one that the end of a snippet cuts through", async () => {
    const KEY = ["-----BEGIN PRIVATE", " KEY-----\nMIIBVgIBADANB/gkqhkiG9w0B/AQEFAASCAUAw\nggE8AgEAAkEAq7BF/shortpiece\n-----END PRIVATE", " KEY-----"].join("");
    const PHRASE = 'password="correct horse battery staple"';
    // The snippet of a hit ends at 140 characters: between the password and the "@" that says what it is.
    const NOTE = `${"The ledger is read from its own database every night. ".repeat(2)}postgres://ledger:pencil${"-window".repeat(4)}@db.local/ledger`;
    // Nothing but the name of the part says what this is, and the end of the snippet leaves six letters of it.
    const BARE = `${"It is written on a card that lies in the safe, and is read out loud by two people every night. ".padEnd(132, "So. ")} k7Qx2m${"V9pL4tR8wN3zB6"}`;
    const dir = await sessions((ws, sc) => {
      const store = createElement(ws, { kind: "container", parentId: "login", name: "DB password", description: PHRASE });
      createRelationship(ws, { sourceId: "web-session", destinationId: store, description: PHRASE });
      createElement(ws, { kind: "container", parentId: "login", name: "Signing key password", description: BARE });
      updateElement(ws, sc, "token-store", {
        data: [
          { name: "DB password", kind: "table", description: PHRASE },
          { name: "Signing token", kind: "table", description: KEY },
        ],
        notes: NOTE,
      });
    });
    const { answers, ask } = agentOn(dir);
    for (const query of ["password", "correct", "token", "ledger", "staple", "night"]) await ask("search", { query, limit: 50 });
    for (const id of ["db-password", "token-store", "web-session--db-password"]) await ask("get_context", { id });
    await ask("get_context", {});
    const all = answers.join("\n");
    for (const piece of ["correct", "horse", "staple", "MIIB", "gkqhk", "shortpiece", "pencil", "window", "k7Qx"]) expect(all.replace(/^You searched.*$/gm, ""), piece).not.toContain(piece);
    expect(all).toContain("The ledger is read from its own database every night.");
  });
});
