/** Which text gets which logo (MOD-23): spellings, version numbers, and the many words that get none because a wrong logo says something untrue. */
import { describe, expect, it } from "vitest";
import { LOGO_ROWS } from "../../src/shared/logoTable.js";
import { LOGOS, logoOf, nameKey } from "../../src/shared/logos.js";

const named = (text: string): string | null => logoOf(text)?.name ?? null;

describe("the logo of a technology", () => {
  // Each line: what the logo is of, then ways that people write it.
  it.each([
    [
      "PostgreSQL",
      "PostgreSQL",
      "postgresql",
      "POSTGRESQL",
      "Postgres",
      "postgres",
      "Postgre SQL",
      "PostgreSQL 16",
      "PostgreSQL 16.3",
      "PostgreSQL v16",
      "Postgres 9.6.24",
      "postgres:16",
      "  PostgreSQL  ",
    ],
    ["Kubernetes", "Kubernetes", "k8s", "K8s", "Kubernetes 1.31", "kubernetes v1.31"],
    ["Node.js", "Node", "Node.js", "node.js", "NodeJS", "node-js", "Node JS", "Node.js 22", "Node 20 LTS", "Node.js 20.x"],
    ["Amazon S3", "S3", "Amazon S3", "AWS S3", "amazon s3", "Amazon Simple Storage Service"],
    ["AWS Lambda", "AWS Lambda", "Amazon Lambda", "aws-lambda", "Lambda"],
    ["Azure", "Azure", "Microsoft Azure", "Azure Functions", "Microsoft Azure Functions", "Azure Service Bus", "Azure Kubernetes Service"],
    [".NET", ".NET", ".NET 8", ".net 6.0", "DotNet", ".NET Core 3.1", ".NET Framework 4.8", "ASP.NET Core"],
    ["Spring", "Spring", "Spring MVC", "Spring Framework 6.1", "Spring Data JPA"],
    ["Spring Boot", "Spring Boot", "SpringBoot", "Spring Boot 3.2.1", "spring-boot"],
    ["React", "React", "React.js", "ReactJS", "React 19", "React 18.2.0", "React Native"],
    ["Angular", "Angular", "Angular 2", "Angular 10", "Angular 17", "Angular v17+", "angular@17.1.0"],
    [
      "AngularJS",
      "AngularJS",
      "Angular.js",
      "Angular 1",
      "Angular 1.x",
      "Angular 1.4",
      "Angular 1.8",
      "Angular 1.8.3",
      "Angular 1.8+",
      "Angular v1",
      "Angular v1.8",
      "angular@1.8.3",
      "Angular1",
      "AngularJS 1.8",
    ],
    ["HTML5", "HTML", "HTML5", "HTML 5", "HTML 5.2"],
    ["Java", "Java", "Java 8", "Java 21 LTS", "Java SE 17", "OpenJDK 21", "JDK 17"],
    ["JavaScript", "JavaScript", "JS", "js", "ES6", "Java Script"],
    ["TypeScript", "TypeScript", "TS", "TypeScript 5.4"],
    ["Python", "Python", "Python 3", "Python3", "Python 3.12", "Python 3.x"],
    ["PHP", "PHP", "PHP 8.3", "PHP8.3", "php8"],
    ["C", "C", "c", "C99"],
    ["C++", "C++", "c++", "C++ 20", "C++20", "CPP"],
    ["C#", "C#", "C# 12", "CSharp"],
    ["Go", "Go", "go", "Golang", "Go 1.22", "go:1.23"],
    ["Oracle", "Oracle", "Oracle Database", "Oracle 19c", "Oracle Database 23ai"],
    ["Microsoft SQL Server", "SQL Server", "SQL Server 2022", "MS SQL Server", "MSSQL"],
    ["Apache Kafka", "Kafka", "Apache Kafka", "Kafka 3.7", "Kafka Streams"],
    ["Apache HTTP Server", "Apache HTTP Server", "Apache httpd"],
    ["Redis", "Redis", "redis:7", "Redis 7.2"],
    ["Google Cloud", "Google Cloud", "GCP", "Google Cloud Platform", "GKE"],
    ["Google Cloud Run", "Google Cloud Run", "Cloud Run", "GCP Cloud Run", "GCP Run"],
    ["Databricks", "Databricks", "Azure Databricks"],
    ["Snowflake", "Snowflake"],
    ["Swift", "Swift", "swift", "Swift 5.10", "SwiftUI"],
    ["OAuth", "OAuth", "OAuth2", "OAuth 2.0"],
    ["GitLab", "GitLab", "GitLab CI", "GitLab CI/CD"],
    ["GitHub Actions", "GitHub Actions", "github-actions"],
  ])("%s", (name, ...spellings) => {
    expect(spellings.map((s) => [s, named(s)])).toEqual(spellings.map((s) => [s, name]));
  });

  it("a whole tag decides, never a word in it", () => {
    const none = [
      "Go live",
      "Go to market",
      "Express delivery",
      "Swift payments",
      "SWIFT payments",
      "C-level",
      "C level",
      "Chef de cuisine",
      "Node pool",
      "Rust belt",
      "Spring cleaning",
      "Lambda calculus",
      "Python script",
      "Oracle of Delphi",
      "Vault door",
      "Apache License",
      "Java and Kotlin",
      "React to events",
      "Snowflake schema",
      "Unity Catalog of our team",
      "Redis or Memcached",
      "not Docker",
      "S3-compatible storage",
    ];
    expect(none.filter((text) => named(text))).toEqual([]);
  });

  it("a word with other meanings, a protocol and a kind of thing have none", () => {
    const none =
      "REST|REST API|HTTP|HTTPS|HTTP/2|JSON/HTTPS|SQL|SQL/TCP|MQ|SOAP|TCP|SMTP|SMS|SFTP|JDBC|Email|Telephone|Batch|Queue|Database|Web|Browser|Mobile app|Flux|Play|Glue|Athena|Bamboo|Box|Teams|Linear|Render|Amazon|Net|Shell|Phoenix|API Gateway|Service Bus|IAM";
    expect(none.split("|").filter((text) => named(text))).toEqual([]);
  });

  it("SWIFT in capitals is the network of the banks and no programming language, and YARN and CAMEL are no names of software either", () => {
    const none = ["SWIFT", "SWIFT 5", "SWIFT-5", "SWIFT_2024", "SWIFT v5", "SWIFT version 5", "SWIFT 5.x", "SWIFT 5 LTS", "SWIFT MT103", "YARN", "YARN 3", "YARN 3.x", "CAMEL"];
    expect(none.filter((text) => named(text))).toEqual([]);
    expect(["Yarn", "yarn", "Yarn 4", "Camel", "Apache CAMEL"].map(named)).toEqual(["Yarn", "Yarn", "Yarn", "Apache Camel", "Apache Camel"]);
  });

  it("what another product or an older form of it is also called has none", () => {
    // Two clouds have load balancers of these names, and two databases are called DocumentDB.
    const none = ["Application Load Balancer", "Network Load Balancer", "Load Balancer", "DocumentDB", "Akka.NET", "JSON5", "JSON 5", "HTML 4.01", "HTML4", "html 3.2"];
    expect(none.filter((text) => named(text))).toEqual([]);
    expect(["AWS Application Load Balancer", "Amazon DocumentDB", "AWS DocumentDB", "Akka", "JSON"].map(named)).toEqual([
      "Elastic Load Balancing",
      "Amazon DocumentDB",
      "Amazon DocumentDB",
      "Akka",
      "JSON",
    ]);
  });

  it("of one letter only the whole tag counts, and digits that belong to a name are no version", () => {
    expect(["C 4", "C4", "C4 model", "R 2", "R2", "R&D", "C-1"].filter((text) => named(text))).toEqual([]);
  });

  it("no text of an object, an empty one or a long one breaks it", () => {
    expect(["", " ", ".", "-", "constructor", "__proto__", "toString", "hasOwnProperty", "a".repeat(100_000), " 1".repeat(50_000), "Java ".repeat(20)].map(named)).toEqual(Array(11).fill(null));
  });
});

describe("the table of logos", () => {
  it("no spelling stands in two rows, and none twice in one", () => {
    const of = new Map<string, string[]>();
    for (const [name, , also] of LOGO_ROWS) for (const s of [name, ...(also ? also.split(", ") : [])]) of.set(nameKey(s), [...(of.get(nameKey(s)) ?? []), `${name}: ${s}`]);
    expect([...of.values()].filter((v) => v.length > 1)).toEqual([]);
  });

  it("each name and each spelling finds the logo of its row, and an ID is plain", () => {
    const wrong = LOGO_ROWS.flatMap(([name, , also]) => [name, ...(also ? also.split(", ") : [])].filter((s) => named(s) !== name).map((s) => `${s} is ${named(s)}`));
    expect(wrong).toEqual([]);
    expect(LOGOS.map((l) => l.id).filter((id) => !/^[a-z0-9+#.]+$/.test(id))).toEqual([]);
  });

  it("the well-known names of each kind are there", () => {
    const famous =
      "JavaScript|TypeScript|Python|Java|C#|C++|Go|Rust|Ruby|PHP|Kotlin|Swift|React|Angular|Vue|Node.js|Django|Spring|.NET|Android|iOS|Flutter|PostgreSQL|MySQL|MongoDB|Redis|Oracle|SQL Server|Elasticsearch|Cassandra|Kafka|RabbitMQ|Snowflake|Databricks|Airflow|Spark|dbt|AWS|Azure|Google Cloud|Cloudflare|Docker|Kubernetes|Terraform|Nginx|GitHub|GitLab|Jenkins|Prometheus|Grafana|Datadog|Splunk Cloud|Okta|Auth0|Stripe|PayPal|Twilio|Slack|Salesforce|SAP|OpenAI|Claude";
    // Splunk has only its written name, which cannot be read at the height of a line of text.
    expect(famous.split("|").filter((f) => !named(f))).toEqual(["Splunk Cloud"]);
  });
});

it("5,000 elements are asked in a few milliseconds, also when each text is another one", () => {
  const texts = Array.from({ length: 5000 }, (_, i) => (i % 2 ? `PostgreSQL ${i}` : `Nobody's own framework, number ${i}`));
  const best = Math.min(
    ...[0, 1, 2].map((round) => {
      const start = performance.now();
      for (const t of texts) logoOf(`${t}${" ".repeat(round)}`);
      return performance.now() - start;
    }),
  );
  expect(best).toBeLessThan(100);
  // Kept answers are the same objects, so a page that compares them draws nothing again.
  expect(logoOf("Postgres")).toBe(logoOf("PostgreSQL 16"));
});
