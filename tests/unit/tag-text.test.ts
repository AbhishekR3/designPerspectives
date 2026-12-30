/** The technology field: a pick from the list of the browser is told apart from typing by the change event's input type, and what the list of dp's own offers, in which order. */

import { describe, expect, it } from "vitest";
import { LOGO_NAMES, logoOf, nameKey } from "../../src/shared/logos.js";
import { isPickedFromList, matching, offered } from "../../ui/src/panels/tagText.js";

describe("a change of a field with a list", () => {
  it("is a pick with no input type or a replacement", () => {
    expect(isPickedFromList(undefined)).toBe(true);
    expect(isPickedFromList("")).toBe(true);
    expect(isPickedFromList("insertReplacementText")).toBe(true);
  });

  it("is typing when typed, deleted, composed, pasted or dropped", () => {
    for (const t of ["insertText", "deleteContentBackward", "insertCompositionText", "insertFromPaste", "insertFromDrop", "historyUndo"]) expect(isPickedFromList(t), t).toBe(false);
  });
});

describe("the names that the list offers", () => {
  const names = ["Oracle Database Schema", "Data Lake", "MySQL", "SQL Server", "PostgreSQL"];

  it("are those that hold what is typed, in any letters, and those that begin with it first", () => {
    expect(matching(names, "sql")).toEqual(["SQL Server", "MySQL", "PostgreSQL"]);
    expect(matching(names, " DATA ")).toEqual(["Data Lake", "Oracle Database Schema"]);
    expect(matching(names, "x")).toEqual([]);
  });

  it("are all of them in their order while nothing is typed", () => {
    expect(matching(names, "  ")).toEqual(names);
  });
});

describe("the technologies that the field offers", () => {
  const known = ["Kafka", "Azure Functions", "AWS S3", "Lambda of ours"];

  it("are only the known ones while nothing is typed, without those that are chosen", () => {
    expect(offered(known, [], " ")).toEqual(known);
    expect(offered(known, ["Kafka"], "")).toEqual(["Azure Functions", "AWS S3", "Lambda of ours"]);
  });

  it("are the known ones first, and then those with a logo that nobody used yet", () => {
    const azure = offered(known, [], "azure");
    expect(azure[0]).toBe("Azure Functions");
    expect(azure).toEqual(expect.arrayContaining(["Azure", "Azure Cosmos DB", "Azure SQL Database", "Azure Event Hubs", "Azure Kubernetes Service", "Azure DevOps"]));
    expect(offered(known, [], "databr")).toEqual(["Databricks", "Databricks SQL", "Databricks Lakehouse"]);
  });

  it("of one cloud are found however its name is written", () => {
    for (const typed of ["aws ec", "AWS EC2", "amazon ec", "Amazon Web Services EC"]) expect(offered(known, [], typed), typed).toContain("Amazon EC2");
    expect(offered(known, [], "aws").slice(0, 1)).toEqual(["AWS S3"]);
    expect(offered(known, [], "aws")).toEqual(expect.arrayContaining(["AWS Lambda", "Amazon EC2", "Amazon RDS", "AWS CDK"]));
    expect(offered(known, [], "gcp run")).toContain("Google Cloud Run");
    expect(offered(known, [], "nodejs")).toEqual(["Node.js"]);
  });

  it("never name one twice, in no spelling, and none that is chosen", () => {
    for (const typed of ["a", "s3", "azure", "aws", "sql", "e"]) {
      const names = offered(known, ["Amazon SQS", "PostgreSQL"], typed);
      expect(new Set(names.map(nameKey)).size, typed).toBe(names.length);
      for (const n of ["Amazon S3", "Amazon SQS", "PostgreSQL", "Azure Event Hub"]) expect(names, typed).not.toContain(n);
    }
  });

  it("are no longer a list than somebody can go through, and none for what fits nothing", () => {
    expect(offered([], [], "a")).toHaveLength(100);
    for (const typed of ["zzz", "\u4e2d", "??"]) expect(offered(known, [], typed), typed).toEqual([]);
    // Signs that count for nothing in a name do not stand for every name.
    expect(offered(known, [], "/").every((n) => n.includes("/"))).toBe(true);
  });

  it("have a logo, each of them", () => {
    expect(LOGO_NAMES.filter((n) => !logoOf(n))).toEqual([]);
    expect(LOGO_NAMES.length).toBeGreaterThan(550);
  });
});
