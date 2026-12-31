/** Stage S4: the deterministic scan, the known-services list, the readiness analysis and the intake (no model, no network). */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkProject } from "../../src/core/cliReports.js";
import { DiskCode, GitCode, type CodeSource } from "../../src/core/codeFiles.js";
import { Drafts } from "../../src/core/drafts.js";
import { ModelError } from "../../src/core/modelEdits.js";
import { BANK_DIR, Project } from "../../src/core/project.js";
import { analyse, canFinalize, readState, snapshotModel, writeAnalysis, writeState, type ModelSnapshot } from "../../src/import/analysis.js";
import { analysisTable, scanProject } from "../../src/import/importStatus.js";
import { defaultIntake, parseIntake, readIntake, writeIntake, type Intake } from "../../src/import/intake.js";
import { KNOWN_SERVICES, matchService } from "../../src/import/knownServices.js";
import { compileGlob, globMatches } from "../../src/import/globs.js";
import { readCompose, readEvidence, scanRepo, writeEvidence, type Evidence } from "../../src/import/scan.js";
import { scaleFactor } from "./largeModel.js";
import { client, demoDir, demoWs, ok, tmpDir } from "./helpers.js";

/** A temporary code folder with the given files. */
function repo(files: Record<string, string>): string {
  const dir = tmpDir();
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const scan = (dir: string, patch: (i: Intake) => void = () => {}): Evidence => {
  const intake = defaultIntake();
  patch(intake);
  return scanRepo(new DiskCode(dir), intake);
};
const ids = (ev: Evidence, level?: string): string[] => ev.facts.filter((f) => !level || f.level === level).map((f) => f.id);

describe("known services", () => {
  it("is sorted, has about 50 entries and matches by ecosystem", () => {
    expect(KNOWN_SERVICES.length).toBeGreaterThanOrEqual(40);
    const names = KNOWN_SERVICES.map((s) => s.system);
    expect(names).toEqual([...names].sort());
    expect(matchService("npm", "stripe")?.system).toBe("Stripe");
    expect(matchService("npm", "@sentry/node")?.system).toBe("Sentry");
    expect(matchService("npm", "express")).toBeNull();
    expect(matchService("pypi", "Sentry_SDK")?.system).toBe("Sentry");
    expect(matchService("go", "github.com/stripe/stripe-go/v76")?.system).toBe("Stripe");
    expect(matchService("image", "docker.io/library/postgres:16")?.system).toBe("PostgreSQL");
    expect(matchService("image", "quay.io/minio/minio@sha256:abc")?.system).toBe("MinIO");
    expect(matchService("image", "mypostgres:1")).toBeNull();
    expect(matchService("host", "api.stripe.com")?.system).toBe("Stripe");
    expect(matchService("host", "notstripe.com")).toBeNull();
  });
  it("looks at the intake's entries first", () => {
    const extra = [{ match: { npm: ["stripe"] }, system: "Our payment gateway", category: "payments" }];
    expect(matchService("npm", "stripe", extra)?.system).toBe("Our payment gateway");
    expect(matchService("npm", "twilio", extra)?.system).toBe("Twilio");
  });
  it("matches Maven by coordinate or whole group, and Cargo, gem, Composer and NuGet by exact name", () => {
    expect(matchService("maven", "com.stripe:stripe-java")?.system).toBe("Stripe");
    expect(matchService("maven", "io.sentry:sentry-spring-boot")?.system).toBe("Sentry");
    expect(matchService("maven", "io.sentry.other:thing")).toBeNull();
    expect(matchService("maven", "com.auth0:java-jwt")).toBeNull();
    expect(matchService("maven", "com.squareup:okhttp")).toBeNull();
    expect(matchService("cargo", "sentry")?.system).toBe("Sentry");
    expect(matchService("cargo", "sentry-core")).toBeNull();
    expect(matchService("gem", "mailchimpmarketing")?.system).toBe("Mailchimp");
    expect(matchService("composer", "Stripe/Stripe-PHP")?.system).toBe("Stripe");
    expect(matchService("composer", "stripe")).toBeNull();
    expect(matchService("nuget", "stripe.NET")?.system).toBe("Stripe");
    expect(matchService("nuget", "Stripe")).toBeNull();
    const extra = [{ match: { maven: ["com.acme"] }, system: "Our library", category: "payments" }];
    expect(matchService("maven", "com.acme:pay", extra)?.system).toBe("Our library");
  });
  it("accepts the five new match keys in the intake and keeps them", () => {
    const match = { maven: ["com.acme"], cargo: ["acme"], gem: ["acme"], composer: ["acme/pay"], nuget: ["Acme.Pay"] };
    const { intake, errors } = parseIntake({ services: [{ match, system: "Acme", category: "payments" }] });
    expect(errors).toEqual([]);
    expect(intake.services[0]!.match).toEqual(match);
  });
});

describe("globs", () => {
  it("supports *, ** and ?", () => {
    const m = (p: string, rel: string) => globMatches(compileGlob(p), rel);
    expect(m("secrets", "a/b/secrets/x.txt")).toBe(true);
    expect(m("*.pem", "keys/a.pem")).toBe(true);
    expect(m("src/**/gen", "src/a/b/gen")).toBe(true);
    expect(m("src/*.ts", "src/a/b.ts")).toBe(false);
    expect(m("src/*.ts", "src/b.ts")).toBe(true);
    expect(m("data/**", "data")).toBe(true);
    expect(m("a?.py", "ab.py")).toBe(true);
    expect(m("a?.py", "abc.py")).toBe(false);
  });
});

describe("scan: manifests", () => {
  it("reads package.json, pyproject.toml, requirements and go.mod", () => {
    const dir = repo({
      "package.json": JSON.stringify(
        { name: "shop", main: "index.js", scripts: { start: "node index.js" }, dependencies: { stripe: "1", express: "4" }, devDependencies: { "@sentry/node": "1" } },
        null,
        2,
      ),
      "svc/pyproject.toml": [
        "[project]",
        'name = "svc"',
        "dependencies = [",
        '  "openai>=1",',
        '  "requests[socks]",',
        "]",
        "[project.optional-dependencies]",
        'dev = ["sentry-sdk"]',
        "[project.scripts]",
        'svc-run = "svc.main:run"',
        "[tool.poetry.dependencies]",
        'python = "^3.11"',
        'twilio = "^8"',
      ].join("\n"),
      "svc/requirements-dev.txt": "# tools\n-r base.txt\nstripe==5.0 # pin\nrequests\n",
      "go/go.mod": "module x\n\nrequire (\n\tgithub.com/stripe/stripe-go/v76 v76.1.0 // indirect\n\tgithub.com/gin-gonic/gin v1\n)\n",
    });
    const ev = scan(dir);
    expect(ids(ev, "c1")).toEqual([
      "service-dependency:go/go.mod:github.com/stripe/stripe-go/v76",
      "service-dependency:package.json:stripe",
      "service-dependency:package.json:@sentry/node",
      "service-dependency:svc/pyproject.toml:openai",
      "service-dependency:svc/pyproject.toml:sentry-sdk",
      "service-dependency:svc/pyproject.toml:twilio",
      "service-dependency:svc/requirements-dev.txt:stripe",
    ]);
    expect(ev.facts.find((f) => f.name === "stripe" && f.path === "package.json")).toMatchObject({ system: "Stripe", line: 8 });
    expect(ids(ev, "c2")).toEqual(["package-entry:package.json:shop", "python-script:svc/pyproject.toml:svc-run"]);
    expect(ev.facts.find((f) => f.kind === "package-entry")?.detail).toBe("main=index.js; scripts.start");
  });
  it("lists a package.json that is not JSON and dynamic dependencies as not parsed", () => {
    const ev = scan(repo({ "package.json": "{ nope", "pyproject.toml": '[project]\ndynamic = ["dependencies", "version"]\n' }));
    expect(ev.notParsed.map((n) => n.path)).toEqual(["package.json", "pyproject.toml"]);
  });
});

describe("scan: containers", () => {
  const compose = [
    "services:",
    "  api:",
    "    build: ./api",
    "    ports:",
    '      - "8080:80"',
    "    depends_on: [db, queue]",
    "    environment:",
    "      - DB_URL=postgres://app:pw@db:5432/app",
    "      - STRIPE_API_URL=https://api.stripe.com/v1",
    "      LEGACY: yes",
    "  db:",
    "    image: postgres:16",
    "  queue:",
    "    image: rabbitmq:3",
    "  web:",
    "    image: nginx",
  ].join("\n");
  it("reads compose, Dockerfile, Kubernetes and serverless files", () => {
    const dir = repo({
      "docker-compose.yml": compose.replace("      LEGACY: yes\n", ""),
      "api/Dockerfile": "FROM node:20 AS build\nFROM node:20-slim\nEXPOSE 3000 9229\n",
      "k8s/app.yaml":
        "apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: worker\n  labels:\n    name: no\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: svc\n---\napiVersion: batch/v1\nkind: CronJob\nmetadata:\n  name: nightly\n",
      "fn/serverless.yml": "service: x\nfunctions:\n  hello:\n    handler: h.hello\n  bye:\n    handler: h.bye\n",
      "api/main.py": "x = 1\n",
    });
    const ev = scan(dir);
    expect(ids(ev, "c2")).toEqual([
      "compose-service:docker-compose.yml:api",
      "compose-service:docker-compose.yml:web",
      "datastore:docker-compose.yml:db",
      "dockerfile:api/Dockerfile:api",
      "k8s-workload:k8s/app.yaml:worker",
      "k8s-workload:k8s/app.yaml:nightly",
      "queue:docker-compose.yml:queue",
      "serverless-function:fn/serverless.yml:hello",
      "serverless-function:fn/serverless.yml:bye",
    ]);
    const f = (id: string) => ev.facts.find((x) => x.id === id)!;
    expect(f("dockerfile:api/Dockerfile:api").detail).toBe("from=node:20-slim; expose=3000,9229");
    expect(f("compose-service:docker-compose.yml:api").detail).toBe("build=./api; ports=8080:80; depends_on=db,queue");
    expect(f("datastore:docker-compose.yml:db")).toMatchObject({ system: "PostgreSQL", detail: "image=postgres:16" });
    expect(f("queue:docker-compose.yml:queue").system).toBe("RabbitMQ");
    expect(f("k8s-workload:k8s/app.yaml:nightly")).toMatchObject({ detail: "kind=CronJob", line: 14 });
    // compose environment: names and the host of a URL, never values
    expect(ids(ev, "c1")).toEqual(["env-var:docker-compose.yml:DB_URL", "env-var:docker-compose.yml:STRIPE_API_URL", "service-host:docker-compose.yml:api.stripe.com"]);
  });
  it("lists an unparseable compose file as not parsed and reads no service from it", () => {
    for (const [label, text] of [
      ["tabs", "services:\n\tapi:\n\t\timage: x\n"],
      ["no services", "version: '3'\nvolumes:\n  a: {}\n"],
      ["anchors", "x-base: &base\n  image: a\nservices:\n  api:\n    <<: *base\n"],
    ] as const) {
      const ev = scan(repo({ "compose.yaml": text }));
      expect(ids(ev, "c2"), label).toEqual([]);
      expect(ev.notParsed.find((n) => n.path === "compose.yaml")?.reason, label).toMatch(/^compose file not parsed: /);
    }
    expect(readCompose("services:\n  a:\n    image: x\n").services.map((s) => s.name)).toEqual(["a"]);
  });
  it("finds components under a container root and the import edges between them", () => {
    const dir = repo({
      "api/Dockerfile": "FROM python:3.12\n",
      "api/orders/__init__.py": "",
      "api/orders/service.py": "from api.billing import charge\n",
      "api/billing/__init__.py": "",
      "api/billing/charge.py": "x = 1\n",
      "api/tiny/one.py": "x = 1\n",
      "api/orders/deep/one.py": "x = 1\n", // deep counts: er lies three folders down
      "api/orders/deep/er/a.py": "x = 1\nfrom api.billing import charge\n",
      "api/orders/deep/er/b.py": "x = 1\n",
    });
    const ev = scan(dir);
    expect(ids(ev, "c3")).toEqual(["component-dir:api/billing:api/billing", "component-dir:api/orders:api/orders"]);
    // service.py and deep/er/a.py each import the package and the module: four file imports
    expect(ev.imports).toEqual([["api/orders", "api/billing", 4]]);
    // with the accepted containers' paths passed in, they replace the roots the scan found
    const own = scanRepo(new DiskCode(dir), defaultIntake(), { containerRoots: ["api/orders"] });
    expect(ids(own, "c3")).toEqual(["component-dir:api/orders/deep/er:api/orders/deep/er"]);
  });
});

describe("scan: C1 evidence", () => {
  it("keeps variable names and hosts of samples, webhook routes and owners, never values", () => {
    const dir = repo({
      "config.example.env":
        "# sample\nSTRIPE_API_KEY=sk-live-ABCDEF123456\nexport DB_PASSWORD=hunter2-planted\nWEBHOOK_URL=https://user:pw-planted@hooks.acme.io/in?token=tok-planted\nSENTRY_DSN=https://abc@o1.ingest.sentry.io/1\nPLAIN=1\n",
      "env.sample": "OPENAI_API_KEY=sk-proj-planted\nBASE=http://localhost:3000\n",
      "docs/CODEOWNERS": "# owners\n*  @acme/platform  dev@acme.io\n/api/ @acme/api\n",
      "src/routes.ts": "app.post('/webhooks/stripe?secret=planted-secret', h);\nconst s = 'STRIPE_WEBHOOK_SECRET';\nrouter.get(`/internal/webhook-retry`);\n",
      "compose.yml": "services:\n  a:\n    image: x\n    environment:\n      API_KEY: sk-live-compose-planted\n",
    });
    const ev = scan(dir);
    const names = (kind: string) => ev.facts.filter((f) => f.kind === kind).map((f) => `${f.path}:${f.name}`);
    expect(names("env-var")).toEqual([
      "compose.yml:API_KEY",
      "config.example.env:STRIPE_API_KEY",
      "config.example.env:DB_PASSWORD",
      "config.example.env:WEBHOOK_URL",
      "config.example.env:SENTRY_DSN",
      "config.example.env:PLAIN",
      "env.sample:OPENAI_API_KEY",
      "env.sample:BASE",
    ]);
    expect(names("service-host")).toEqual(["config.example.env:o1.ingest.sentry.io"]);
    expect(ev.facts.find((f) => f.name === "o1.ingest.sentry.io")?.system).toBe("Sentry");
    expect(names("external-host")).toEqual(["config.example.env:hooks.acme.io"]);
    expect(names("webhook-route")).toEqual(["src/routes.ts:/webhooks/stripe", "src/routes.ts:/internal/webhook-retry"]);
    // A file, a package, a label and a test are no address of this system.
    const none = repo({
      "a.ts": 'import x from "webhooks/stripe";\nconst y = require("hooks/webhook");\nimport "./webhook/a";\n',
      "b.ts": 'const p = "src/webhook/stripe.ts", q = "github.com/acme/webhooks", r = "routes.ts:/webhooks/a";\n',
      "tests/a.test.ts": 'call("/webhooks/stripe");\n',
      "urls.py": 'path("webhooks/stripe/", h)\npath("/webhook/<int:id>", h)\npath("/webhook/{id:int}/x", h)\npath("/webhook/:id", h)\npath("/webhook.php", h)\n',
    });
    expect(scan(none).facts.flatMap((f) => (f.kind === "webhook-route" ? [f.name] : []))).toEqual(["webhooks/stripe/", "/webhook/<int:id>", "/webhook/{id:int}/x", "/webhook/:id", "/webhook.php"]);
    const routes = (files: Record<string, string>) => scan(repo(files)).facts.flatMap((f) => (f.kind === "webhook-route" ? [`${f.path}:${f.line}:${f.name}`] : []));
    // An address in a comment is an example or a route that is gone. What looks like a comment in a string is none, and the rest
    // of a page around its code is none either.
    expect(
      routes({
        "a.ts": '// app.post("/webhooks/:id", h)\r\n/* old:\r\n * "/webhooks/old" */ app.post("/webhooks/new", h);\r\nget("https://a.example"); post("/webhooks/after", h); // "/webhooks/gone"\r\n',
        "b.py": '# path("/webhooks/py-old")\npath("/webhooks/py", h)  # was "/webhooks/x"\n',
        "c.php": '<form action="/webhooks/form">\n<?php\n# "/webhooks/hash"\nroute("/webhooks/php"); /* "/webhooks/block" */ ?>\n<a href="/webhooks/link">x</a>\n',
        "d.go": '/*\n"/webhooks/in-block"\n*/\nmux.Handle("/webhooks/go", h)\nmux.Handle(`/webhooks/raw`, h)\n',
        "e.rb": '=begin\npost "/webhooks/doc"\n=end\npost "/webhooks/rb" do\n',
      }),
    ).toEqual([
      "a.ts:3:/webhooks/new",
      "a.ts:4:/webhooks/after",
      "b.py:2:/webhooks/py",
      "c.php:1:/webhooks/form",
      "c.php:4:/webhooks/php",
      "c.php:5:/webhooks/link",
      "d.go:4:/webhooks/go",
      "d.go:5:/webhooks/raw",
      "e.rb:4:/webhooks/rb",
    ]);
    // Marks that never close: no comment, and the address stays.
    expect(routes({ "f.ts": 'post("/webhooks/a", h); /* not closed\npost("/webhooks/b", h);\n' })).toEqual(["f.ts:1:/webhooks/a", "f.ts:2:/webhooks/b"]);
    expect(names("codeowner")).toEqual(["docs/CODEOWNERS:@acme/platform", "docs/CODEOWNERS:dev@acme.io", "docs/CODEOWNERS:@acme/api"]);
    expect(ev.facts.find((f) => f.name === "DB_PASSWORD")?.detail).toBe("secret-like name, value not kept");
    expect(ev.notParsed).toEqual([]);
    const text = JSON.stringify(ev);
    for (const secret of ["sk-live", "hunter2", "pw-planted", "tok-planted", "sk-proj", "planted-secret", "compose-planted", "abc@"]) expect(text).not.toContain(secret);
    // and what is written to disk
    writeEvidence(dir, ev);
    const disk = fs.readFileSync(path.join(dir, "architecture", "import", "evidence.json"), "utf-8");
    for (const secret of ["sk-live", "hunter2", "pw-planted", "tok-planted", "sk-proj"]) expect(disk).not.toContain(secret);
    expect(readEvidence(dir)).toEqual(ev);
  });
});

describe("scan: the JVM and the other manifests", () => {
  it("gives a container for a Maven module with a main method, a war and a named main class, none for a library or a parent", () => {
    const pom = (artifact: string, more = "") => `<project><artifactId>${artifact}</artifactId>${more}</project>`;
    const main = "package shop;\npublic class App {\n  public static void main(String[] args) {}\n}\n";
    const ev = scan(
      repo({
        "pom.xml": pom("parent", "<packaging>pom</packaging><modules><module>app</module><module>lib</module></modules>"),
        "app/pom.xml": pom("shop-app", "<dependencies><dependency><groupId>com.stripe</groupId><artifactId>stripe-java</artifactId></dependency></dependencies>"),
        "app/src/main/java/shop/App.java": main,
        "lib/pom.xml": pom("shop-lib"),
        "lib/src/main/java/shop/Money.java": "package shop;\nclass Money {}\n",
        "lib/src/test/java/shop/MoneyTest.java": main,
        "web/build.gradle": "plugins {\n  id 'war'\n}\n",
        "job/build.gradle.kts": 'application {\n  mainClass.set("shop.Job")\n}\ndependencies {\n  implementation(libs.sentry)\n  implementation(libs.gone)\n}\n',
        "gradle/libs.versions.toml": '[libraries]\nsentry = "io.sentry:sentry:1"\n',
      }),
    );
    expect(ev.facts.filter((f) => f.kind === "package-entry").map((f) => [f.name, f.path, f.detail])).toEqual([
      ["shop-app", "app/pom.xml", "maven module; app/src/main/java/shop/App.java has a main method"],
      ["job", "job/build.gradle.kts", "gradle module; main class shop.Job"],
      ["web", "web/build.gradle", "gradle module; packaging war"],
    ]);
    expect(ids(ev, "c1")).toEqual(["service-dependency:app/pom.xml:com.stripe:stripe-java", "service-dependency:job/build.gradle.kts:io.sentry:sentry"]);
    expect(ev.notParsed).toEqual([{ path: "job/build.gradle.kts", reason: "not read: 1 library the version catalog does not give (libs.gone)" }]);
  });
  it("reads the dependencies of Cargo, Bundler, Composer and .NET, and says what is not JSON", () => {
    const ev = scan(
      repo({
        "rs/Cargo.toml": '[dependencies]\nsentry = "1"\n',
        "rb/Gemfile": 'gem "stripe"\n',
        "php/composer.json": '{ "require": { "twilio/sdk": "1" } }',
        "bad/composer.json": "{",
        "net/App.csproj": '<Project><ItemGroup><PackageReference Include="SendGrid" /></ItemGroup></Project>',
      }),
    );
    expect(ev.facts.filter((f) => f.kind === "service-dependency").map((f) => f.system)).toEqual(["SendGrid", "Twilio", "Stripe", "Sentry"]);
    expect(ev.notParsed).toEqual([{ path: "bad/composer.json", reason: "not valid JSON" }]);
  });
  it("says the languages of a component folder, most first", () => {
    const ev = scan(repo({ "svc/A.java": "class A {}\n", "svc/B.java": "class B {}\n", "svc/C.kt": "class C\n", "web/a.ts": "x\n", "web/b.ts": "x\n", "web/c.ts": "x\n" }));
    expect(ev.facts.filter((f) => f.kind === "component-dir").map((f) => f.detail)).toEqual([
      "3 source files (2 java, 1 kotlin); no container found, code root used",
      "3 source files (typescript); no container found, code root used",
    ]);
  });
});

describe("scan: imports of every language", () => {
  const go = (name: string, imports = "") => `package ${name}\n${imports}\nfunc F${name}() {}\n`;
  /** Two Go files of `cart` import the package `pay`, which has three files. */
  const shop = (under: string) =>
    Object.fromEntries(
      Object.entries({
        "go.mod": "module example.com/shop\n",
        "cart/add.go": go("cart", 'import "example.com/shop/pay"\n'),
        "cart/remove.go": go("cart", 'import (\n  "fmt"\n  "example.com/shop/pay"\n)\n'),
        "pay/card.go": go("pay"),
        "pay/cash.go": go("pay"),
        "pay/refund.go": go("pay"),
      }).map(([rel, text]) => [`${under}${rel}`, text]),
    );
  it("counts an import of a Go package once for each importing file", () => {
    const ev = scan(repo(shop("")));
    expect(ev.imports).toEqual([["cart", "pay", 2]]);
    expect(ev.files.notAnalysable).toEqual({});
  });
  it("draws the edges between Java component folders", () => {
    const ev = scan(
      repo({
        "web/Page.java": "package web;\nimport billing.Invoice;\nclass Page {}\n",
        "web/Form.java": "package web;\nimport billing.*;\nclass Form {}\n",
        "billing/Invoice.java": "package billing;\nclass Invoice {}\n",
        "billing/Total.java": "package billing;\nclass Total {}\n",
      }),
    );
    expect(ev.imports).toEqual([["web", "billing", 2]]);
  });
  it("says which file's imports could not be read", () => {
    const heredocs = Array.from({ length: 3000 }, (_, i) => `<<A${i}\n`).join(""); // none of them ends
    const ev = scan(repo({ "a/x.rb": heredocs, "a/y.rb": "x\n" }));
    expect(ev.files.notAnalysable).toEqual({ ruby: 1 });
    expect(ev.notParsed).toEqual([{ path: "a/x.rb", reason: "imports not read: it has too many quotes that never close" }]);
  });
  it("draws the edges of a Go container and warns about its unmapped code in dp check", async () => {
    const dir = demoDir();
    for (const [rel, text] of Object.entries(shop("sample_code/shop/"))) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    const c = client(dir);
    await ok(c.patch("/api/elements/payments-service", { codePaths: ["sample_code/shop"] }));
    await ok(c.post("/api/import/scan"));
    expect(readEvidence(dir)!.imports).toContainEqual(["sample_code/shop/cart", "sample_code/shop/pay", 2]);
    const warnings = checkProject(new Project(dir)).warnings.filter((w) => /unmapped/.test(w));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/Payments Service.*5 source files.*cart\/add\.go/);
  });
});

describe("scan: folders deeper than the component depth", () => {
  const at = "src/main/java/com/acme";
  const cls = (pkg: string, name: string, imports = "") => `package com.acme.${pkg};\n${imports}class ${name} {}\n`;
  const tree = {
    [`${at}/web/Page.java`]: cls("web", "Page", "import com.acme.billing.Invoice;\n"),
    [`${at}/web/Form.java`]: cls("web", "Form"),
    [`${at}/billing/Invoice.java`]: cls("billing", "Invoice"),
    [`${at}/billing/Total.java`]: cls("billing", "Total"),
    "src/test/java/com/acme/web/PageTest.java": cls("web", "PageTest"),
    "src/test/java/com/acme/web/FormTest.java": cls("web", "FormTest"),
  };
  const depth = (ev: Evidence) => ev.limits.filter((l) => l.kind === "component-depth");
  const c3 = (files: Record<string, string>, edit?: Parameters<typeof scan>[1]) =>
    scan(repo(files), edit)
      .facts.filter((f) => f.kind === "component-dir")
      .map((f) => f.path);
  /** Two source files in each folder. */
  const two = (...dirs: string[]) => Object.fromEntries(dirs.flatMap((d) => ["A", "B"].map((n) => [`${d}/${n}.java`, `class ${n} {}\n`])));
  it("does not count a folder that only leads to one other: long package paths give components", () => {
    const ev = scan(repo({ ...tree, "src/main/resources/application.yml": "a: 1\n", "src/main/resources/db/V1.sql": "select 1;\n" }));
    // `src` also holds tests and `main` also holds data: neither is another way on. The test folders are no candidates.
    expect(ev.facts.filter((f) => f.kind === "component-dir").map((f) => f.path)).toEqual([`${at}/billing`, `${at}/web`]);
    expect(ev.imports).toEqual([[`${at}/web`, `${at}/billing`, 1]]);
    expect(depth(ev)).toEqual([]);
  });
  it("counts a folder with a source file of its own, a folder with two ways on, and the folder itself", () => {
    // x (one file) 1, y 2, z 3.
    expect(c3({ "x/Main.java": "class Main {}\n", ...two("x/y", "x/y/z") })).toEqual(["x/y"]);
    // a leads to b and c: a 1, b 2, d 3. c and e only lead on: f 2.
    expect(c3({ ...two("a/b/d", "a/c/e/f"), "a/b/One.java": "class One {}\n" })).toEqual(["a/c/e/f"]);
    expect(c3(two("a/b", "a/c/e/f"))).toEqual(["a/b", "a/c/e/f"]);
    expect(c3(two("a/b", "a/c/e/f"), (i) => void (i.settings.componentDepth = 1))).toEqual([]);
    expect(c3(two("a/b/c"), (i) => void (i.settings.componentDepth = 1))).toEqual(["a/b/c"]);
  });
  it("takes tests beside the source and Kotlin build files for no other way on", () => {
    const pkg = "com/acme/shop";
    const scala = {
      [`src/main/scala/${pkg}/orders/A.scala`]: "class A\n",
      [`src/main/scala/${pkg}/orders/B.scala`]: "class B\n",
      [`src/main/scala/${pkg}/pay/A.scala`]: "class A\n",
      [`src/main/scala/${pkg}/pay/B.scala`]: "class B\n",
    };
    const specs = { [`src/test/scala/${pkg}/orders/ASpec.scala`]: "class ASpec\n", [`src/test/scala/${pkg}/orders/BSpec.scala`]: "class BSpec\n" };
    expect(c3({ ...scala, ...specs })).toEqual([`src/main/scala/${pkg}/orders`, `src/main/scala/${pkg}/pay`]);
    const app = [`app/src/main/java/${pkg}/orders`, `app/src/main/java/${pkg}/pay`];
    // Below the root too: `settings.gradle.kts` and a script plugin.
    for (const build of ["build.gradle.kts", "settings.gradle.kts", "jacoco.gradle.kts"]) expect(c3({ [`app/${build}`]: "plugins {}\n", ...two(...app) }), build).toEqual(app);
    for (const tests of ["test", "it", "integrationTest"]) expect(c3(two(...app, `app/src/${tests}/java/${pkg}/flows`)), tests).toEqual(app);
  });
  it("brings in no folder of tests alone that was too deep before", () => {
    const py = (d: string, ...names: string[]) => Object.fromEntries(names.map((n) => [`${d}/${n}.py`, "x = 1\n"]));
    expect(c3({ ...py("src/acme/shop/orders", "a", "b"), ...py("src/acme/shop/pay", "a", "b"), ...py("src/acme/shop/tests", "test_a", "test_b") })).toEqual([
      "src/acme/shop/orders",
      "src/acme/shop/pay",
    ]);
    // One that is shallow enough is left out by its name (interview-scan.test.ts).
    expect(c3({ ...py("shop/orders", "a", "b"), ...py("shop/tests", "test_a", "test_b") })).toEqual(["shop/orders"]);
    expect(c3({ "tests/Acme.Shop.Tests/Orders/ATests.cs": "class ATests {}\n", "tests/Acme.Shop.Tests/Orders/BTests.cs": "class BTests {}\n" })).toEqual([]);
  });
  it("counts from the nearest container", () => {
    const files = { "svc/Dockerfile": "FROM x\n", ...two("svc/src/main/java/com/acme/shop/cart", "svc/src/main/java/com/acme/shop/pay", "tools/gen") };
    expect(c3(files)).toEqual(["svc/src/main/java/com/acme/shop/cart", "svc/src/main/java/com/acme/shop/pay"]);
  });
  it("says how many folders are left out, without the test folders", () => {
    const ev = scan(repo({ ...two("a/b/c/d", "a/b/c/e", "a/x"), "src/test/java/com/acme/deep/web/PageTest.java": "x\n", "src/test/java/com/acme/deep/web/FormTest.java": "x\n" }));
    expect(ev.facts.filter((f) => f.kind === "component-dir").map((f) => f.path)).toEqual(["a/x"]);
    expect(depth(ev)).toEqual([
      {
        kind: "component-depth",
        detail:
          "2 folders with source files lie deeper than 2 folders under the code folder, so no component candidate holds them. A folder that only leads to one other folder is not counted. To include them, raise settings.componentDepth (at most 10) in architecture/import/intake.json.",
      },
    ]);
  });
  it("names the one container root, in the singular, and gives no advice at the deepest setting", () => {
    const files = { "svc/Dockerfile": "FROM x\n", "svc/a/One.java": "class One {}\n", "svc/a/b/One.java": "class One {}\n", ...two("svc/a/b/c") };
    expect(depth(scan(repo(files)))).toEqual([
      {
        kind: "component-depth",
        path: "svc",
        detail:
          "1 folder with source files lies deeper than 2 folders under a container, so no component candidate holds it. A folder that only leads to one other folder is not counted. To include it, raise settings.componentDepth (at most 10) in architecture/import/intake.json.",
      },
    ]);
    const path11 = "a/b/c/d/e/f/g/h/i/j/k";
    const deep = Object.fromEntries([...path11].flatMap((c, i) => (c === "/" ? [[`${path11.slice(0, i)}/One.java`, "class One {}\n"]] : [])));
    Object.assign(deep, two(path11));
    expect(depth(scan(repo(deep), (i) => void (i.settings.componentDepth = 10)))[0]?.detail).toBe(
      "1 folder with source files lies deeper than 10 folders under the code folder, so no component candidate holds it. A folder that only leads to one other folder is not counted.",
    );
  });
  it("has no such limit when the depth reaches them", () => {
    const deep = two("a/b/c/d", "a/b/c/e", "a/x");
    expect(c3(deep, (i) => void (i.settings.componentDepth = 10))).toEqual(["a/b/c/d", "a/b/c/e", "a/x"]);
    expect(depth(scan(repo(deep), (i) => void (i.settings.componentDepth = 10)))).toEqual([]);
    expect(depth(scan(repo({ "api/a.py": "x\n", "api/b.py": "x\n" })))).toEqual([]);
    // A deeper folder inside a component is part of it.
    expect(depth(scan(repo({ "api/a.py": "x\n", "api/b.py": "x\n", "api/v1/orders/a.py": "x\n", "api/v1/orders/b.py": "x\n" })))).toEqual([]);
  });
  it("gives the same bytes for two scans", () => {
    const dir = repo(tree);
    expect(JSON.stringify(scan(dir))).toBe(JSON.stringify(scan(dir)));
  });
});

describe("scan: text made to be slow or to write to the terminal", () => {
  /** A scan of one hostile file is done within its limit. */
  const quick = (files: Record<string, string>): Evidence => {
    const dir = repo(files);
    const t = performance.now();
    const ev = scan(dir);
    expect(performance.now() - t).toBeLessThan(1500 * scaleFactor);
    return ev;
  };
  it("a long line of webhook with no closing quote", () => {
    const ev = quick({ "a.py": `x = "${"webhook".repeat(70_000)}\ny = "/hooks/webhook?${"a".repeat(250)}"\n` });
    expect(ev.facts.filter((f) => f.kind === "webhook-route").map((f) => f.name)).toEqual(["/hooks/webhook"]);
  });
  it("a long line of opening braces in a pyproject.toml", () => {
    const ev = quick({ "pyproject.toml": `[project]\ndependencies = [\n${"{".repeat(500_000)}\n  "stripe", { a = "b" },\n]\n` });
    expect(ids(ev, "c1")).toEqual(["service-dependency:pyproject.toml:stripe"]);
  });
  it("a package.json with very many dependencies", () => {
    const deps = Array.from({ length: 25_000 }, (_, i) => `"p${i}": "1"`).join(",\n");
    const ev = quick({ "package.json": `{"dependencies": {\n${deps},\n"stripe": "1"}}` });
    expect(ev.facts.find((f) => f.name === "stripe")?.line).toBe(25_002);
  });
  it("control characters of an intake file do not reach the terminal", () => {
    const dir = demoDir();
    const project = new Project(dir);
    const drafts = new Drafts(project);
    const write = (data: unknown) => {
      fs.mkdirSync(path.join(dir, "architecture", "import"), { recursive: true });
      fs.writeFileSync(path.join(dir, "architecture", "import", "intake.json"), JSON.stringify(data));
    };
    const run = () => scanProject(project, drafts, new DiskCode(dir));
    write({ scope: { otherRepos: ["shop\u001b]0;x\u0007\nmore"] } });
    const table = analysisTable(run().analysis);
    expect(table).toContain("other repositories (shop ]0;x  more)");
    for (const c of ["\u0007", "\u001b"]) expect(table).not.toContain(c);
    write({ "bad\u001b[2J": 1 });
    expect(run).toThrow(/bad \[2J unknown field/);
  });
});

describe("scan: caps and confinement", () => {
  it("records every cap it hits", () => {
    const files: Record<string, string> = { "a/b/c/d/deep.py": "x\n", "big.py": "x = 1\n" + "#".repeat(2000), "bin.py": "x\u0000y", "logo.png": "not really" };
    for (let i = 0; i < 6; i++) files[`many/f${i}.py`] = "x = 1\n";
    const ev = scan(repo(files), (i) => {
      i.settings.maxFiles = 8;
      i.settings.maxDepth = 3;
      i.settings.maxFileBytes = 1000;
    });
    expect(ev.limits.map((l) => l.kind)).toEqual(["file-too-large", "max-depth", "max-files"]);
    expect(ev.limits.find((l) => l.kind === "max-depth")?.path).toBe("a/b/c/d");
    expect(ev.limits.find((l) => l.kind === "file-too-large")?.path).toBe("big.py");
    expect(ev.files.total).toBe(8);
    expect(ev.files.binary).toBe(2);
    expect(ids(ev, "c4")).toContain("source-file:big.py:big.py");
    expect(ids(ev, "c4")).not.toContain("source-file:bin.py:bin.py");
  });
  it("says the true size of a file over the limit, also where dP reads only its start or cannot ask for the size", () => {
    const dir = repo({
      // 3,000,042 bytes: a read gives the first 1,000,000 characters.
      "big.ts": "x".repeat(3_000_042),
      // Few bytes on the disk, three times as many as text: no UTF-8.
      "latin.ts": "x = 1;\n",
      "over.ts": "y".repeat(600),
      "small.ts": "z = 1;\n",
    });
    fs.writeFileSync(path.join(dir, "latin.ts"), Buffer.alloc(400, 0xe9));
    const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf-8" }).trim();
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-q", "-m", "files");
    const intake = defaultIntake();
    intake.settings.maxFileBytes = 500;
    const of = (code: CodeSource) =>
      scanRepo(code, intake)
        .limits.filter((l) => l.kind === "file-too-large")
        .map((l) => `${l.path}: ${l.detail}`);
    const said = ["big.ts: 3000042 bytes is over 500: not parsed", "over.ts: 600 bytes is over 500: not parsed"];
    const disk = new DiskCode(dir);
    expect(of(disk)).toEqual(said);
    expect(of(new GitCode(dir, "", git("rev-parse", "HEAD"), "HEAD"))).toEqual(said);
    const noSize: CodeSource = { hasRoot: true, label: "test", kind: (rel) => disk.kind(rel), list: (rel) => disk.list(rel), read: (rel) => disk.read(rel) };
    expect(of(noSize)).toEqual(["big.ts: more than 1,000,000 bytes is over 500: not parsed", "latin.ts: 1200 bytes is over 500: not parsed", said[1]]);
  });
  it("does not follow a link that leaves the code folder, and of the hidden paths reads only .github/CODEOWNERS and a sample environment file", () => {
    const outside = repo({ "package.json": JSON.stringify({ dependencies: { stripe: "1" } }), "secret.py": "x = 1\n" });
    const dir = repo({
      "ok/main.py": "x = 1\n",
      ".hidden/package.json": JSON.stringify({ dependencies: { twilio: "1" } }),
      ".env.example": "HIDDEN_VAR=1\n",
      ".github/CODEOWNERS": "* @hidden/team\n",
    });
    fs.symlinkSync(outside, path.join(dir, "linked"));
    fs.symlinkSync(path.join(outside, "secret.py"), path.join(dir, "link.py"));
    const ev = scan(dir);
    expect(ids(ev)).toEqual(["codeowner:.github/CODEOWNERS:@hidden/team", "env-var:.env.example:HIDDEN_VAR", "source-file:ok/main.py:main.py"]);
    expect(ev.notParsed.map((n) => n.path)).toEqual(["link.py", "linked"]);
    expect(JSON.stringify(ev)).not.toMatch(/stripe|twilio/);
  });
  it("skips build folders, the intake's exclude and mustNotOpen globs, and narrows to include", () => {
    const dir = repo({
      "src/a.py": "x\n",
      "src/gen/g.py": "x\n",
      "src/keep.py": "x\n",
      "node_modules/x/i.py": "x\n",
      "architecture/workspace.json": "{}",
      "vendor/v.py": "x\n",
      "secrets/key.py": "x\n",
      "other/o.py": "x\n",
      "package.json": JSON.stringify({ dependencies: { stripe: "1" } }),
    });
    const ev = scan(dir, (i) => {
      i.scope.exclude = ["src/gen"];
      i.mustNotOpen = ["secrets", "package.json"];
    });
    expect(ids(ev, "c4")).toEqual(["source-file:other/o.py:o.py", "source-file:src/a.py:a.py", "source-file:src/keep.py:keep.py"]);
    expect(ev.facts.some((f) => f.name === "stripe")).toBe(false);
    expect(ev.files.skipped).toEqual([
      { path: "architecture", reason: "ignored folder" },
      { path: "node_modules", reason: "ignored folder" },
      { path: "package.json", reason: "mustNotOpen" },
      { path: "secrets", reason: "mustNotOpen" },
      { path: "src/gen", reason: "scope.exclude" },
      { path: "vendor", reason: "ignored folder" },
    ]);
    const only = scan(dir, (i) => {
      i.scope.include = ["src"];
    });
    expect(ids(only, "c4")).toEqual(["source-file:src/a.py:a.py", "source-file:src/gen/g.py:g.py", "source-file:src/keep.py:keep.py"]);
  });
  it("counts languages whose imports are not read", () => {
    const ev = scan(repo({ "A.java": "class A {}\n", "b.swift": "import B\n", "c.py": "x\n", "README.md": "# hi\n" }));
    expect(ev.files.notAnalysable).toEqual({ swift: 1 });
    expect(ev.files.byLanguage).toEqual({ java: 1, markdown: 1, python: 1, swift: 1 });
    expect(ev.files.sizes).toEqual([["README.md", 5]]);
  });
});

describe("scan: determinism", () => {
  const files = {
    "package.json": JSON.stringify({ name: "p", main: "i.js", dependencies: { stripe: "1" } }),
    "p/a.ts": "import { b } from './b';\n",
    "p/b.ts": "export const b = 1;\n",
    "p/sub/c.ts": "import '../a';\n",
    "p/sub/d.ts": "x\n",
    "config.example.env": "A=https://api.openai.com\n",
    "compose.yml": "services:\n  db:\n    image: redis\n",
  };
  it("gives byte-identical evidence for the same tree, twice and in another folder", () => {
    const a = repo(files);
    const b = repo(files);
    const first = scan(a);
    expect(scan(a)).toEqual(first);
    writeEvidence(a, first);
    writeEvidence(a, first);
    writeEvidence(b, scan(b));
    const read = (d: string) => fs.readFileSync(path.join(d, "architecture", "import", "evidence.json"), "utf-8");
    expect(read(a)).toBe(read(b));
    expect(read(a)).not.toMatch(/\/(tmp|var|private)\//);
    expect(read(a)).toMatch(/\n$/);
  });
  it("scans the sample code of the frozen bank to a stable result", () => {
    const ev = scanRepo(new DiskCode(path.join(BANK_DIR, "sample_code")), defaultIntake());
    // The demo has a compose file, a Dockerfile and a package.json, so api/ and payments/ are container roots (a root itself is not a component) and the flat folders hold no components.
    expect(ids(ev, "c3")).toEqual([]);
    expect(ids(ev, "c2")).toEqual([
      "compose-service:docker-compose.yml:api",
      "compose-service:docker-compose.yml:payments-service",
      "datastore:docker-compose.yml:db",
      "datastore:docker-compose.yml:cache",
      "dockerfile:api/Dockerfile:api",
      "package-entry:payments/package.json:payments-service",
      "queue:docker-compose.yml:broker",
    ]);
    expect(ev.facts.filter((f) => f.level === "c4").length).toBe(36);
    expect(ev.files.total).toBe(43);
    expect(ev.files).toMatchObject({ byLanguage: { python: 13, typescript: 23 }, notAnalysable: {}, binary: 0 });
    expect(ev.limits).toEqual([]);
    expect(ids(ev, "c4")).toMatchInlineSnapshot(`
      [
        "source-file:api/__init__.py:__init__.py",
        "source-file:api/accounts.py:accounts.py",
        "source-file:api/email_sender.py:email_sender.py",
        "source-file:api/mainframe_facade.py:mainframe_facade.py",
        "source-file:api/reset_password.py:reset_password.py",
        "source-file:api/security.py:security.py",
        "source-file:api/sign_in.py:sign_in.py",
        "source-file:api/store.py:store.py",
        "source-file:notifications/channels.ts:channels.ts",
        "source-file:notifications/listener.ts:listener.ts",
        "source-file:notifications/router.ts:router.ts",
        "source-file:notifications/templates.ts:templates.ts",
        "source-file:payments/controller.ts:controller.ts",
        "source-file:payments/fraud-client.ts:fraud-client.ts",
        "source-file:payments/mainframe.ts:mainframe.ts",
        "source-file:payments/orchestrator.ts:orchestrator.ts",
        "source-file:payments/publisher.ts:publisher.ts",
        "source-file:payments/session.ts:session.ts",
        "source-file:payments/types.ts:types.ts",
        "source-file:payments/validator.ts:validator.ts",
        "source-file:pipeline/__init__.py:__init__.py",
        "source-file:pipeline/consume.py:consume.py",
        "source-file:pipeline/dag.py:dag.py",
        "source-file:pipeline/load_warehouse.py:load_warehouse.py",
        "source-file:pipeline/mask_pii.py:mask_pii.py",
        "source-file:statements/apply_fees.ts:apply_fees.ts",
        "source-file:statements/balances.ts:balances.ts",
        "source-file:statements/convert_currency.ts:convert_currency.ts",
        "source-file:statements/encrypt.ts:encrypt.ts",
        "source-file:statements/enrich.ts:enrich.ts",
        "source-file:statements/fetch_batch.ts:fetch_batch.ts",
        "source-file:statements/parse_records.ts:parse_records.ts",
        "source-file:statements/render_pdf.ts:render_pdf.ts",
        "source-file:statements/types.ts:types.ts",
        "source-file:statements/upload.ts:upload.ts",
        "source-file:statements/validate.ts:validate.ts",
      ]
    `);
  });
});

// ------------------------------------------------------------------ analysis

const fact = (kind: string, level: "c1" | "c2" | "c3" | "c4", name: string, p: string, extra: object = {}) => ({ id: `${kind}:${p}:${name}`, level, kind, name, path: p, ...extra });

function crafted(): Evidence {
  const c4 = ["api/a.py", "api/b.py", "web/x.ts", "web/y.ts", "misc/z.py"].map((p) => fact("source-file", "c4", path.basename(p), p, { detail: "400 bytes; python" }));
  return {
    schemaVersion: 2,
    reader: 1,
    codeRoot: ".",
    facts: [
      fact("service-dependency", "c1", "stripe", "package.json", { system: "Stripe" }),
      fact("service-host", "c1", "api.stripe.com", "config.example.env", { system: "Stripe" }),
      fact("service-dependency", "c1", "twilio", "package.json", { system: "Twilio" }),
      fact("external-host", "c1", "hooks.acme.io", "config.example.env"),
      fact("dockerfile", "c2", "api", "api/Dockerfile"),
      fact("compose-service", "c2", "api", "compose.yml"),
      fact("datastore", "c2", "db", "compose.yml", { system: "PostgreSQL" }),
      fact("component-dir", "c3", "api", "api"),
      fact("component-dir", "c3", "web", "web"),
      ...c4,
    ],
    files: {
      total: 5,
      byLanguage: { python: 3, typescript: 2 },
      notAnalysable: {},
      binary: 0,
      skipped: [],
      sizes: [
        ["package.json", 400],
        ["config.example.env", 200],
        ["api/Dockerfile", 100],
        ["compose.yml", 300],
      ],
    },
    imports: [],
    ambiguous: { count: 0, imports: [] },
    notParsed: [],
    limits: [],
  };
}

function el(id: string, name: string, kind: ModelSnapshot["elements"][number]["kind"], extra: Partial<ModelSnapshot["elements"][number]> = {}) {
  return { id, name, kind, parent: null, external: false, description: "", technology: "", codePaths: [], ...extra };
}

describe("analysis", () => {
  const intake = (patch: (i: Intake) => void = () => {}) => {
    const i = defaultIntake();
    patch(i);
    return i;
  };
  const state = (over: object = {}) => ({ ignore: [], levels: { c1: false, c2: false, c3: false, c4: false }, ...over });

  it("counts candidates, decided and left per level, with tokens and passes", () => {
    const model: ModelSnapshot = {
      elements: [
        el("stripe", "Stripe", "softwareSystem", { description: "Payments" }),
        el("shop", "Shop", "softwareSystem"),
        el("api", "API", "container", { codePaths: ["api"], description: "d", technology: "Python" }),
        el("orders", "Orders", "component", { codePaths: ["api/a.py"], parent: "api" }),
      ],
      relationships: [
        { id: "shop--stripe", source: "shop", target: "stripe", description: "Uses" },
        { id: "api--orders", source: "api", target: "orders", description: "Calls" },
      ],
    };
    const a = analyse(
      crafted(),
      model,
      intake((i) => (i.settings.passBudgetTokens = 1000)),
      state({ ignore: ["c1:host:hooks.acme.io"] }),
    );
    const [c1, c2, c3, c4] = a.levels;
    expect(c1).toMatchObject({ candidates: 3, accepted: 1, ignored: 1, decided: 2, undecided: 1, needDescription: 1, needLabel: 1, left: 3, effortItems: 3, state: "in progress" });
    expect(c1!.items.map((c) => [c.id, c.status, c.matchedBy])).toEqual([
      ["c1:system:Stripe", "accepted", "stripe"],
      ["c1:system:Twilio", "left", undefined],
      ["c1:host:hooks.acme.io", "ignored", undefined],
    ]);
    expect(c1!.bytes).toBe(600); // package.json + config.example.env
    expect(c1!.tokens).toBe(150);
    // api (Dockerfile + compose service merge into one candidate) and db
    expect(c2).toMatchObject({ candidates: 2, decided: 1, undecided: 1, left: 1, state: "in progress", bytes: 400, tokens: 100, passes: 1 });
    expect(c2!.items.map((c) => [c.id, c.kind, c.status])).toEqual([
      ["c2:api", "compose-service", "accepted"],
      ["c2:db", "datastore", "left"],
    ]);
    expect(c3).toMatchObject({ candidates: 2, decided: 1, undecided: 1, bytes: 1600, tokens: 400 });
    expect(c4).toMatchObject({ candidates: 5, accepted: 2, decided: 2, undecided: 3, left: 3, effortItems: 0, unmappedTotal: 3, unmapped: ["misc/z.py", "web/x.ts", "web/y.ts"] });
    // totals: C1 to C3, plus five intake questions (all empty)
    expect(a.totals).toMatchObject({
      candidates: 7 + 5,
      decided: 4,
      left: 3 + 1 + 2 + 5,
      effortItems: 3 + 1 + 2 + 5,
      intakeUnanswered: ["system.name", "system.purpose", "audience", "ownership", "runtime"],
      unmappedFiles: 3,
    });
  });

  it("applies the recommendation rules and their thresholds", () => {
    const model: ModelSnapshot = { elements: [], relationships: [] };
    const rule = (a: ReturnType<typeof analyse>, name: RegExp) => a.recommendation.rules.find((r) => name.test(r.rule))!;
    const small = analyse(crafted(), model, intake(), state());
    expect(small.recommendation.mode).toBe("one-go");
    expect(small.recommendation.rules.every((r) => !r.fired)).toBe(true);
    expect(small.recommendation.rules.length).toBe(5);

    const files = analyse(
      crafted(),
      model,
      intake((i) => (i.settings.stepByStep.files = 4)),
      state(),
    );
    expect(files.recommendation.mode).toBe("step-by-step");
    expect(rule(files, /source files/)).toMatchObject({ fired: true, value: 5, threshold: 4 });
    const boxes = analyse(
      crafted(),
      model,
      intake((i) => (i.settings.stepByStep.containers = 1)),
      state(),
    );
    expect(rule(boxes, /container/)).toMatchObject({ fired: true, value: 2, threshold: 1 });
    const repos = analyse(
      crafted(),
      model,
      intake((i) => (i.scope.otherRepos = ["billing"])),
      state(),
    );
    expect(rule(repos, /repositories/)).toMatchObject({ fired: true, value: 1, threshold: 0 });
    expect(repos.cannotSee.join("\n")).toMatch(/billing/);
    const passes = analyse(
      crafted(),
      model,
      intake((i) => (i.settings.passBudgetTokens = 1000)),
      state(),
    );
    expect(rule(passes, /passes/)).toMatchObject({ fired: false, value: 1 });
    const many = analyse(
      crafted(),
      model,
      intake((i) => ((i.settings.passBudgetTokens = 1000), (i.settings.stepByStep.passes = 0))),
      state(),
    );
    expect(rule(many, /passes/).fired).toBe(true);
    const java = crafted();
    java.files.notAnalysable = { java: 3 };
    const j = analyse(java, model, intake(), state());
    expect(j.recommendation.mode).toBe("step-by-step");
    expect(j.cannotSee[0]).toMatch(/3 java file/);
  });

  it("derives level states from the depth and the final flags", () => {
    const model: ModelSnapshot = { elements: [], relationships: [] };
    const a = analyse(
      crafted(),
      model,
      intake((i) => (i.depth = "c2")),
      state({ levels: { c1: true, c2: false, c3: true, c4: false } }),
    );
    expect(a.levels.map((l) => l.state)).toEqual(["final", "not started", "stopped here", "stopped here"]);
    expect(a.levels[2]!.inScope).toBe(false);
    expect(a.totals.candidates).toBe(3 + 2 + 5);
    expect(a.broken).toEqual(["c3 is final but 3 c1 candidate(s) are undecided", "c3 is final but c2 is not"]);
  });

  it("lists what keeps a level from being final", () => {
    const model: ModelSnapshot = {
      elements: [el("shop", "Shop", "softwareSystem"), el("api", "API", "container", { description: "d" })],
      relationships: [
        { id: "shop--api", source: "shop", target: "api", description: "uses" },
        { id: "shop--api-2", source: "shop", target: "api", description: "Uses 2" },
        { id: "shop--api-3", source: "shop", target: "api", description: "Sends orders to" },
      ],
    };
    const a = analyse(crafted(), model, intake(), state());
    const out = canFinalize("c2", a, model, ["Two elements share the ID x."], 2);
    expect(out).toEqual([
      `${a.levels[1]!.undecided} candidate(s) are not decided`,
      "dp check shows 1 error(s): Two elements share the ID x.",
      "1 object(s) have no technology: API",
      '2 relationship(s) have no label or only "uses": shop--api, shop--api-2',
      "2 low-confidence item(s) are waiting for a decision",
    ]);
    expect(canFinalize("c4", a, model, []).length).toBe(1);
    const clean: ModelSnapshot = { elements: [el("a", "A", "softwareSystem", { description: "x" })], relationships: [] };
    const none: Evidence = { ...crafted(), facts: [] };
    expect(canFinalize("c1", analyse(none, clean, intake(), state()), clean, [])).toEqual([]);
  });

  it("reads the model of the demo workspace", () => {
    const snap = snapshotModel(demoWs());
    expect(snap.elements.length).toBeGreaterThan(5);
    expect(snap.elements.some((e) => e.kind === "component" && e.codePaths.length > 0)).toBe(true);
    // the code root of a project is the project folder, so the demo's code paths start with sample_code/
    const dir = demoDir();
    const a = analyse(scanRepo(new DiskCode(dir), defaultIntake()), snap, defaultIntake(), state());
    expect(a.levels[2]!.items.map((c) => c.id)).toEqual([]); // api/ and payments/ are container roots: the flat demo folders hold no components
    expect(a.levels[1]!.accepted).toBeGreaterThan(0); // payments-service
    expect(a.levels[3]).toMatchObject({ candidates: 36 });
    expect(a.levels[3]!.accepted).toBeGreaterThan(0);
    expect(a.levels[3]!.accepted + a.levels[3]!.undecided).toBe(36);
  });

  it("stores the state and the analysis deterministically", () => {
    const dir = tmpDir();
    expect(readState(dir)).toEqual({ ignore: [], levels: { c1: false, c2: false, c3: false, c4: false } });
    writeState(dir, { ignore: ["vendor/**", "b", "b", "c1:host:x"], levels: { c1: true, c2: false, c3: false, c4: false } });
    expect(readState(dir)).toEqual({ ignore: ["b", "c1:host:x", "vendor/**"], levels: { c1: true, c2: false, c3: false, c4: false } });
    expect(() => writeState(dir, { ignore: ["../x"], levels: { c1: false, c2: false, c3: false, c4: false } })).toThrow(ModelError);
    fs.writeFileSync(path.join(dir, "architecture", "import", "levels.json"), '{"c1": "yes"}');
    expect(() => readState(dir)).toThrow(/c1 must be true or false/);
    const a = analyse(crafted(), { elements: [], relationships: [] }, defaultIntake(), readState(tmpDir()));
    const d1 = tmpDir();
    const d2 = tmpDir();
    writeAnalysis(d1, a);
    writeAnalysis(d2, analyse(crafted(), { elements: [], relationships: [] }, defaultIntake(), readState(tmpDir())));
    const read = (d: string) => fs.readFileSync(path.join(d, "architecture", "import", "analysis.json"), "utf-8");
    expect(read(d1)).toBe(read(d2));
  });
});

// ------------------------------------------------------------------ intake

describe("intake", () => {
  it("has defaults and an absent file is valid", () => {
    const dir = tmpDir();
    const { intake, errors } = readIntake(dir);
    expect(errors).toEqual([]);
    expect(intake).toEqual(defaultIntake());
    expect(intake.depth).toBe("c4");
    expect(intake.settings).toMatchObject({
      maxFiles: 20000,
      maxFileBytes: 524288,
      maxDepth: 25,
      componentDepth: 2,
      componentMinFiles: 2,
      secondsPerItem: 20,
      stepByStep: { files: 300, containers: 5, passes: 2 },
    });
  });
  it("writes atomically in a stable key order and reads it back", () => {
    const dir = tmpDir();
    const written = writeIntake(dir, {
      depth: "c2",
      system: { purpose: "Sells things", name: " Shop " },
      glossary: [{ term: "PSP", means: "payment provider" }],
      mustNotOpen: ["secrets/**"],
      services: [{ system: "Gateway", category: "payments", match: { npm: ["gw"] } }],
      settings: { maxFiles: 50 },
    });
    expect(written.system.name).toBe("Shop");
    const text = fs.readFileSync(path.join(dir, "architecture", "import", "intake.json"), "utf-8");
    expect(Object.keys(JSON.parse(text))).toEqual(["schemaVersion", "system", "audience", "scope", "depth", "ownership", "runtime", "glossary", "mustNotOpen", "services", "settings"]);
    expect(Object.keys(JSON.parse(text).system)).toEqual(["name", "purpose"]);
    expect(readIntake(dir)).toEqual({ intake: written, errors: [] });
    expect(fs.readdirSync(path.join(dir, "architecture", "import"))).toEqual(["intake.json"]);
  });
  it("rejects unknown keys and bad values with field paths", () => {
    const bad = parseIntake({
      colour: "red",
      system: { name: 3, extra: 1 },
      depth: "c5",
      scope: { include: ["ok", "", "../x", "/abs"], exclude: "no" },
      glossary: [{ term: "a" }],
      services: [{ system: "X", category: "c", match: { npm: [], hex: ["x"] } }],
      settings: { maxFiles: 0, secondsPerItem: 1.5, stepByStep: { files: "many", extra: 1 } },
      mustNotOpen: [3],
    });
    expect(bad.errors.map((e) => `${e.path}: ${e.message}`)).toEqual([
      "colour: unknown field",
      "system.extra: unknown field",
      "system.name: must be text",
      "scope.include[1]: must be a non-empty glob",
      'scope.include[2]: must not contain ".."',
      "scope.include[3]: must be relative to the code root",
      "scope.exclude: must be a list",
      "depth: must be one of c1, c2, c3, c4",
      "glossary[0].means: is required",
      "mustNotOpen[0]: must be a non-empty glob",
      "services[0].match.hex: unknown field",
      "services[0].match: needs at least one name to match",
      "settings.maxFiles: must be between 1 and 1000000",
      "settings.secondsPerItem: must be a whole number",
      "settings.stepByStep.extra: unknown field",
      "settings.stepByStep.files: must be a whole number",
    ]);
    expect(parseIntake([]).errors).toEqual([{ path: "", message: "must be an object" }]);
    expect(() => writeIntake(tmpDir(), { depth: "c9" })).toThrow(/depth must be one of/);
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, "architecture", "import"), { recursive: true });
    fs.writeFileSync(path.join(dir, "architecture", "import", "intake.json"), "{ not json");
    expect(readIntake(dir).errors[0]!.message).toMatch(/not valid JSON/);
  });
});
