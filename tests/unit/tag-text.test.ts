/** The technology field: a pick from the list of the browser is told apart from typing by the change event's input type, and what the list of dp's own offers, in which order. */

import { describe, expect, it } from "vitest";
import { SUGGESTED_TECH } from "../../src/core/modelEdits.js";
import { LOGO_ROWS } from "../../src/shared/logoTable.js";
import { logoOf } from "../../src/shared/logos.js";
import { OFFERED, SAME, technologyKey } from "../../src/shared/technologyNames.js";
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
  const known = ["Kafka", "Azure Functions", "AWS S3", "Node.js", "GCP Cloud Run", "SQL Server", "Lambda of ours"];
  /** What the page knows of a project: the names of its model, then the ones that dP offers in every project (`technologyCatalog`). */
  const project = (...names: string[]) => [...new Set([...names, ...SUGGESTED_TECH])];

  it("are only the known ones while nothing is typed, without those that are chosen", () => {
    expect(offered(known, [], " ")).toEqual(known);
    expect(offered(known, ["Kafka"], "")).toEqual(known.slice(1));
  });

  it("are the known ones first, and then those with a logo that nobody used yet", () => {
    const azure = offered(known, [], "azure");
    expect(azure[0]).toBe("Azure Functions");
    expect(azure).toEqual(expect.arrayContaining(["Azure", "Azure Cosmos DB", "Azure SQL Database", "Azure Event Hubs", "Azure Kubernetes Service", "Azure DevOps"]));
    expect(offered(known, [], "databr")).toEqual(["Databricks", "Databricks SQL", "Databricks Lakehouse"]);
  });

  it("of one cloud are found however its name is written", () => {
    for (const typed of ["aws ec", "AWS EC2", "amazon ec", "Amazon Web Services EC"]) expect(offered(known, [], typed), typed).toContain("Amazon EC2");
    expect(offered(known, [], "aws").slice(0, 2)).toEqual(["AWS S3", "AWS"]);
    expect(offered(known, [], "aws")).toEqual(expect.arrayContaining(["AWS Lambda", "Amazon EC2", "Amazon RDS", "AWS CDK"]));
    expect(offered(known, [], "gcp")).toEqual(expect.arrayContaining(["GCP Cloud Run", "Google Cloud Storage", "Google Cloud SQL"]));
    for (const [typed, name] of [
      ["sagemaker", "Amazon SageMaker"],
      ["amazon ecr", "Amazon ECR"],
      ["google kub", "Google Kubernetes Engine"],
      ["vertex", "Google Vertex AI"],
    ] as const)
      expect(offered(known, [], typed), typed).toEqual([name]);
  });

  it("are found in another spelling, so that nobody stores a second one", () => {
    for (const [typed, name] of [
      ["nodejs", "Node.js"],
      ["google cloud run", "GCP Cloud Run"],
      ["amazon s3", "AWS S3"],
      ["microsoft azure func", "Azure Functions"],
    ] as const)
      expect(offered(known, [], typed)[0], typed).toBe(name);
  });

  it("are found by their full name where the common one is short, and by their other names", () => {
    for (const [typed, name] of [
      ["amazon sqs", "SQS"],
      ["amazon sq", "SQS"],
      ["apache kafka", "Kafka"],
      ["microsoft sql server", "SQL Server"],
      ["golang", "Go"],
      ["golan", "Go"],
      ["js", "JavaScript"],
      ["k8s", "Kubernetes"],
      ["amazon web", "AWS"],
    ] as const)
      expect(offered(project(), [], typed)[0], typed).toBe(name);
    expect(offered(project(), [], "aws")).toEqual(expect.arrayContaining(["SQS", "SNS", "Kinesis", "DynamoDB"]));
    expect(offered(project(), [], "apache")).toEqual(expect.arrayContaining(["Kafka", "Spark", "Airflow", "Flink", "Apache Cassandra"]));
  });

  it("have the name that the model uses, and not the common one beside it", () => {
    expect(offered(project("Apache Kafka"), [], "kafka")).toEqual(["Apache Kafka"]);
    expect(offered(project("Golang"), [], "go")).toContain("Golang");
    expect(offered(project("Golang"), [], "go")).not.toContain("Go");
    expect(offered(project("Apache Kafka", "Golang"), [], "")).not.toEqual(expect.arrayContaining(["Kafka"]));
    for (const [chosen, typed, not] of [
      ["Amazon Web Services", "aws", "AWS"],
      ["React.js", "react", "React"],
      ["Golang", "go", "Go"],
      ["K8s", "kub", "Kubernetes"],
      ["PostgreSQL Database", "postgres", "PostgreSQL"],
    ] as const)
      expect(offered(project(chosen), [chosen], typed), chosen).not.toContain(not);
    // A part or an edition is another thing.
    expect(offered(project(), ["React", "Spring"], "react")).toContain("React Native");
    expect(offered(project(), ["Spring Framework"], "spring")).toEqual(expect.arrayContaining(["Spring Boot", "Spring MVC", "Spring Batch"]));
  });

  it("never name one twice, in no spelling and not in short, and none that is chosen", () => {
    expect(offered(known, [], "kafka")).toEqual(["Kafka"]);
    expect(offered(known, ["Kafka"], "kafka")).toEqual([]);
    expect(offered(known, ["Apache Kafka"], "kafka")).toEqual([]);
    expect(offered(known, [], "sql server")).toEqual(["SQL Server"]);
    // A product is another thing than what it belongs to.
    expect(offered(known, ["Azure"], "azure f")).toContain("Azure Functions");
    for (const typed of ["a", "s3", "azure", "aws", "sql", "e"]) {
      const names = offered(known, ["Amazon SQS", "PostgreSQL"], typed);
      expect(new Set(names.map(technologyKey)).size, typed).toBe(names.length);
      for (const n of ["Amazon S3", "Amazon SQS", "PostgreSQL", "Azure Event Hub"]) expect(names, typed).not.toContain(n);
    }
  });

  it("are no longer a list than somebody can go through, and none for what fits nothing", () => {
    expect(offered([], [], "a")).toHaveLength(150);
    for (const typed of ["zzz", "\u4e2d", "??"]) expect(offered(known, [], typed), typed).toEqual([]);
    // Signs that count for nothing in a name do not stand for every name.
    expect(offered(known, [], "/").every((n) => n.includes("/"))).toBe(true);
  });

  it("have a logo, each of them", () => {
    expect(OFFERED.filter((n) => !logoOf(n.name))).toEqual([]);
    expect(OFFERED.length).toBeGreaterThan(650);
    // Each technology of the table is there, once, and by the name that its owner writes.
    const names = OFFERED.map((n) => n.name);
    expect(LOGO_ROWS.map(([name]) => name).filter((name) => !names.includes(name))).toEqual([]);
    expect(new Set(OFFERED.map((n) => n.key)).size).toBe(OFFERED.length);
  });

  it("have other names that stand for the same logo, and each only once", () => {
    const seen = new Set<string>();
    for (const [name, others] of SAME) {
      expect(
        OFFERED.map((n) => n.name),
        name,
      ).toContain(name);
      for (const other of others.split(", ")) {
        expect(logoOf(other)?.id, other).toBe(logoOf(name)!.id);
        expect(technologyKey(other), other).toBe(technologyKey(name));
        expect(seen.has(other), other).toBe(false);
        seen.add(other);
      }
    }
  });
});
