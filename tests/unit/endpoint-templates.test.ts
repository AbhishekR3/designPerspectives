/** Which operations of an API description an endpoint of a relationship is about: parameters, words that fill one, the rest of a path, the base path of a server, and full addresses. */

import { describe, expect, test } from "vitest";
import { endpointKey, endpointMatches, operationsFor, type PathTemplate } from "../../src/core/endpoints.js";

/** "GET /orders/{id}" as an operation; `bases` are the paths of its servers. */
const op = (text: string, ...bases: string[]): PathTemplate => {
  const [method = "", path = ""] = text.split(" ");
  return { method, path, ...(bases.length ? { bases } : {}) };
};
const words = (list: readonly PathTemplate[]): string[] => list.map((o) => `${o.method} ${o.path}`);
/** What an endpoint ("GET /orders/42") is about, of these operations. */
const named = (endpoint: string, ...operations: (string | PathTemplate)[]): string[] => words(operationsFor(operations.map((o) => (typeof o === "string" ? op(o) : o)))(op(endpoint)));

describe("operationsFor", () => {
  test("a parameter is the same however it is written and called", () => {
    const paths = ["GET /orders/{orderId}/lines/{no}"];
    expect(named("GET /orders/:id/lines/:line", ...paths)).toEqual(paths);
    expect(named("GET /orders/{id}/lines/{line}", ...paths)).toEqual(paths);
    expect(named("GET /orders/:id/lines", ...paths)).toEqual([]);
    expect(named("GET /orders/:id/lines/:line/more", ...paths)).toEqual([]);
  });

  test("the method is equal, or any on either side", () => {
    const paths = ["GET /orders", "POST /orders"];
    expect(named("POST /orders", ...paths)).toEqual(["POST /orders"]);
    expect(named("DELETE /orders", ...paths)).toEqual([]);
    expect(named("* /orders", ...paths)).toEqual(paths);
    expect(named("DELETE /orders", "* /orders")).toEqual(["* /orders"]);
  });

  test("a word fills a parameter only where no path says that word", () => {
    expect(named("GET /orders/42", "GET /orders/{id}")).toEqual(["GET /orders/{id}"]);
    expect(named("GET /orders/latest", "GET /orders/{id}", "GET /orders/latest")).toEqual(["GET /orders/latest"]);
    // The path that says the word is meant, also when it has no operation of this method.
    expect(named("DELETE /orders/latest", "DELETE /orders/{id}", "GET /orders/latest")).toEqual([]);
    expect(named("GET /a/b/c", "GET /{x}/{y}/c", "GET /a/{y}/c", "GET /{x}/b/{z}")).toEqual(["GET /a/{y}/c"]);
  });

  test("a parameter of the endpoint is never a fixed word", () => {
    expect(named("GET /orders/:id", "GET /orders/latest")).toEqual([]);
    expect(named("GET /orders/:id", "GET /orders/latest", "GET /orders/{x}")).toEqual(["GET /orders/{x}"]);
  });

  test("a final * is the rest, on either side", () => {
    const paths = ["GET /orders", "GET /orders/{id}", "GET /orders/{id}/lines", "GET /users"];
    expect(named("GET /orders/*", ...paths)).toEqual(paths.slice(0, 3));
    expect(named("GET /*", ...paths)).toEqual(paths);
    expect(named("GET /files/a/b.txt", "GET /files/*")).toEqual(["GET /files/*"]);
  });

  test("a path counts with and without the path of a server", () => {
    const paths = [op("GET /orders", "/v1", "/v2")];
    for (const endpoint of ["GET /orders", "GET /v1/orders", "GET /v2/orders", "GET /v1/orders/"]) expect(named(endpoint, ...paths), endpoint).toEqual(["GET /orders"]);
    expect(named("GET /v3/orders", ...paths)).toEqual([]);
    expect(named("GET /v1", ...paths)).toEqual([]);
  });

  test("a full address counts by its path, and a query does not count", () => {
    expect(named("GET https://api.example.com/v1/orders?page=:n#top", op("GET /orders", "/v1"))).toEqual(["GET /orders"]);
    expect(named("GET https://api.example.com", "GET /")).toEqual(["GET /"]);
    expect(named("GET /orders?state=open", "GET /orders")).toEqual(["GET /orders"]);
  });

  test("a parameter inside a segment", () => {
    expect(named("GET /files/:id.json", "GET /files/{name}.json")).toEqual(["GET /files/{name}.json"]);
    expect(named("GET /files/report.json", "GET /files/{name}.json", "GET /files/{name}")).toEqual(["GET /files/{name}.json", "GET /files/{name}"]);
    expect(named("GET /files/.json", "GET /files/{name}.json")).toEqual([]);
    expect(named("GET /range/1-5", "GET /range/{from}-{to}")).toEqual(["GET /range/{from}-{to}"]);
    expect(named("GET /range/15", "GET /range/{from}-{to}")).toEqual([]);
  });

  test("letter case counts, percent signs do not, and names every object has are only words", () => {
    expect(named("GET /Orders", "GET /orders")).toEqual([]);
    expect(named("GET /caf%C3%A9", "GET /café")).toEqual(["GET /café"]);
    expect(named("GET /%E0%A4%A", "GET /%E0%A4%A")).toEqual(["GET /%E0%A4%A"]);
    expect(named("GET /constructor/__proto__", "GET /constructor/{x}")).toEqual(["GET /constructor/{x}"]);
  });

  test("the operations come in the order given, the same ones each time", () => {
    const operations = [op("POST /orders"), op("GET /orders/{id}"), op("GET /orders")];
    const look = operationsFor(operations);
    expect(look(op("* /orders"))).toEqual([operations[0], operations[2]]);
    expect(look(op("* /orders"))[0]).toBe(operations[0]);
    expect(operationsFor([])(op("GET /orders"))).toEqual([]);
  });

  test("a hostile path is looked at in linear time", () => {
    const start = performance.now();
    named(`GET /${"{".repeat(200_000)}`, `GET /${"{a".repeat(100_000)}`);
    named(`GET /${"a-".repeat(50_000)}`, `GET /${"{x}-".repeat(50_000)}b`);
    named(`GET ${"/".repeat(200_000)}`, `GET /${"a/".repeat(100_000)}`);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});

test("endpointKey is one text for the ways to write an endpoint", () => {
  const key = endpointKey(op("GET /orders/{id}"));
  for (const same of ["GET /orders/:orderId", "GET https://api.example.com/orders/:id", "GET /orders/:id/"]) expect(endpointKey(op(same)), same).toBe(key);
  for (const other of ["POST /orders/:id", "GET /orders", "GET /orders/42"]) expect(endpointKey(op(other)), other).not.toBe(key);
});

test("what a call matches is as it was: a word in braces is a word there", () => {
  const call = new URL("http://localhost:4200/orders/42");
  expect(endpointMatches({ method: "GET", path: "/orders/:id" }, "GET", call)).toBe(true);
  expect(endpointMatches({ method: "GET", path: "/orders/{id}" }, "GET", call)).toBe(false);
});
