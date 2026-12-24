/** Wave 15a: what the scan writes down for the guided interview: unknown packages, compose services and links, owner rules, package and README texts, folders left out by name, import examples, and no secret in any of them. */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DiskCode } from "../../src/core/codeFiles.js";
import { READER_VERSION } from "../../src/core/codePatterns.js";
import { defaultIntake, type Intake } from "../../src/import/intake.js";
import { imageName, isDevOnlyImage } from "../../src/import/knownServices.js";
import { composerPackage, goModule, readGemfile, readGradleBuild, readPom, readReadme, tomlPackage } from "../../src/import/manifests.js";
import { ownersOf, readOwnerRules } from "../../src/import/ownerRules.js";
import { additionsOf, readEvidence, scanInputs, scanRepo, writeEvidence, type Evidence, type ScanOptions } from "../../src/import/scan.js";
import { tmpDir } from "./helpers.js";
import { scaleFactor } from "./largeModel.js";

/** A temporary code folder with the given files. */
function repo(files: Record<string, string>): string {
  const dir = tmpDir();
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const scan = (files: Record<string, string>, options: ScanOptions = {}, edit: (i: Intake) => void = () => {}): Evidence => {
  const intake = defaultIntake();
  edit(intake);
  return scanRepo(new DiskCode(repo(files)), intake, options);
};
const more = (files: Record<string, string>, options?: ScanOptions) => additionsOf(scan(files, options));
const json = (v: unknown) => JSON.stringify(v, null, 2);
/** Two source files in each folder. */
const two = (...dirs: string[]) => Object.fromEntries(dirs.flatMap((d) => ["a", "b"].map((n) => [`${d}/${n}.py`, "x = 1\n"])));
const components = (ev: Evidence) => ev.facts.filter((f) => f.kind === "component-dir").map((f) => f.path);

/** Built from parts, so that no secret scanner stops at this file. */
const TOKEN = ["ghp", "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAb7d"].join("_");

describe("packages no known service matches", () => {
  const list = (files: Record<string, string>) => more(files).unknownDependencies.map((d) => [`${d.ecosystem}:${d.name}`, d.path, d.line, d.aside, d.more]);
  it("are listed once, at the first manifest by path, with how many others name them", () => {
    expect(
      list({
        "web/package.json": json({ dependencies: { "acme-tax": "1", react: "1" }, devDependencies: { vitest: "1" } }),
        "api/package.json": json({ dependencies: { "acme-tax": "1", stripe: "1" }, devDependencies: { react: "1", "@types/node": "1" } }),
      }),
    ).toEqual([
      ["npm:acme-tax", "api/package.json", 3, undefined, 1],
      // Used for development here, but not in web.
      ["npm:react", "api/package.json", 7, undefined, 1],
      ["npm:@types/node", "api/package.json", 8, "dev", undefined],
      ["npm:vitest", "web/package.json", 7, "dev", undefined],
    ]);
  });
  it("are set aside when every manifest asks for them only for development or indirectly", () => {
    const asides = Object.fromEntries(
      more({
        "pyproject.toml":
          '[project]\ndependencies = ["fastapi"]\n[project.optional-dependencies]\npdf = ["weasyprint"]\ndev = ["ruff"]\n[tool.poetry.group.test.dependencies]\npytest = "8"\n[dependency-groups]\nlint = [\n  "mypy",\n]\n',
        "requirements-dev.txt": "tox\n",
        "requirements/test.txt": "coverage\n",
        "requirements/web.txt": "uvicorn\n",
        "go.mod": "module example.com/shop\nrequire github.com/gin-gonic/gin v1\nrequire (\n\tgolang.org/x/sys v0 // indirect\n)\n",
        "Cargo.toml": '[package]\nname = "shop"\n[dependencies]\nserde = "1"\n[dev-dependencies]\nmockito = "1"\n[build-dependencies]\ncc = "1"\n',
        Gemfile:
          'gem "rails"\ngroup :development, :test do\n  platforms :ruby do\n    gem "byebug"\n  end\n  gem "rspec"\nend\ngem "puma"\ngem "rubocop", group: :development\ngem "mixed", groups: [:production, :test]\n',
        "composer.json": json({ require: { "acme/tax": "1", "acme/both": "1" }, "require-dev": { "phpunit/phpunit": "1", "acme/both": "1" } }),
        "pom.xml":
          "<project><artifactId>a</artifactId><dependencies><dependency><groupId>org.junit</groupId><artifactId>junit</artifactId><scope>test</scope></dependency><dependency><groupId>io.jsonwebtoken</groupId><artifactId>jjwt-api</artifactId></dependency></dependencies></project>",
        "app/build.gradle": 'dependencies {\n  implementation "com.acme:tax:1"\n  testImplementation "org.mockito:mockito-core:1"\n  kapt "com.acme:gen:1"\n}\n',
        "Shop.Tests.csproj": '<Project><ItemGroup><PackageReference Include="xunit" /></ItemGroup></Project>',
        "Shop.csproj": '<Project><ItemGroup><PackageReference Include="Acme.Tax" /><PackageReference Include="StyleCop" PrivateAssets="all" /></ItemGroup></Project>',
      }).unknownDependencies.map((d) => [d.name, d.aside]),
    );
    const aside = (what: string | undefined) =>
      Object.keys(asides)
        .filter((n) => asides[n] === what)
        .sort();
    expect(aside(undefined)).toEqual(
      ["fastapi", "weasyprint", "uvicorn", "github.com/gin-gonic/gin", "serde", "rails", "puma", "mixed", "acme/tax", "acme/both", "io.jsonwebtoken:jjwt-api", "com.acme:tax", "Acme.Tax"].sort(),
    );
    expect(aside("dev")).toEqual(
      [
        "ruff",
        "pytest",
        "mypy",
        "tox",
        "coverage",
        "mockito",
        "cc",
        "byebug",
        "rspec",
        "rubocop",
        "phpunit/phpunit",
        "org.junit:junit",
        "org.mockito:mockito-core",
        "com.acme:gen",
        "xunit",
        "StyleCop",
      ].sort(),
    );
    expect(aside("indirect")).toEqual(["golang.org/x/sys"]);
  });
  it("leave out the code folder's own packages", () => {
    const pom = (artifact: string, deps = "", group = "<parent><groupId>com.acme</groupId></parent>") =>
      `<project>${group}<artifactId>${artifact}</artifactId><dependencies>${deps}</dependencies></project>`;
    const dep = (group: string, artifact: string) => `<dependency><groupId>${group}</groupId><artifactId>${artifact}</artifactId></dependency>`;
    expect(
      list({
        "apps/web/package.json": json({ name: "web", dependencies: { "@shop/ui": "workspace:*", lodash: "4" } }),
        "libs/ui/package.json": json({ name: "@shop/ui" }),
        "py/pyproject.toml": '[project]\nname = "Shop_Core"\n',
        "py/requirements.txt": "shop-core\nhttpx\n",
        "go/go.mod": "module example.com/shop\n",
        "go/tool/go.mod": "module example.com/tool\nrequire example.com/shop/pay v1\nrequire example.com/shopping v1\n",
        "jvm/a/pom.xml": pom("a", dep("com.acme", "b") + dep("com.other", "b")),
        "jvm/b/pom.xml": pom("b"),
      }).map(([name]) => name),
    ).toEqual(["npm:lodash", "go:example.com/shopping", "maven:com.other:b", "pypi:httpx"]);
  });
  it("keep no name that is an address or looks like a secret, and say so", () => {
    const ev = scan({ "package.json": json({ dependencies: { "https://x.io/a": "1", "-x": "1", fine: "1", [TOKEN]: "1" } }) });
    expect(additionsOf(ev).unknownDependencies.map((d) => d.name)).toEqual(["fine"]);
    expect(ev.notParsed).toEqual([{ path: "package.json", reason: "a package is not listed: its name looks like a secret" }]);
    expect(JSON.stringify(ev)).not.toContain(TOKEN);
  });
  it("are cut at 5,000, the ones nearest to the code folder staying", () => {
    const deps = (from: string, n: number) => json({ dependencies: Object.fromEntries(Array.from({ length: n }, (_, i) => [`${from}${i}`, "1"])) });
    const ev = scan({ "a/b/package.json": deps("deep", 5000), "z.txt": "", "package.json": deps("top", 3) });
    const names = additionsOf(ev).unknownDependencies.map((d) => d.name);
    expect(names).toHaveLength(5000);
    expect(names).toEqual(expect.arrayContaining(["top0", "top1", "top2", "deep0"]));
    expect(ev.limits).toEqual([{ kind: "unknownDependencies", detail: "packages dp does not know: 3 more are not listed" }]);
  });
});

describe("compose services", () => {
  const parts = (files: Record<string, string>) => more(files).composeParts;
  it("give their folder, image and a published port", () => {
    const compose = [
      "services:",
      "  api:",
      "    build: ./api",
      "    ports: ['80:80']",
      "  root:",
      "    build:",
      "      context: .",
      "  gone:",
      "    build: ../other",
      "  absent:",
      "    build: ./absent",
      "  own:",
      "    image: ${REGISTRY}/Shop/api:${TAG}",
      "  picked:",
      "    image: ${IMAGE:-postgres:16}",
      "  pinned:",
      `    image: docker.io/library/redis:7@sha256:${"3f1a".repeat(16)}`,
    ].join("\n");
    expect(parts({ "compose.yml": compose, "api/a.py": "x\n" })).toEqual([
      { path: "compose.yml", name: "api", line: 2, folder: "api", ports: true },
      { path: "compose.yml", name: "root", line: 5, folder: "." },
      { path: "compose.yml", name: "gone", line: 8 },
      { path: "compose.yml", name: "absent", line: 10 },
      { path: "compose.yml", name: "own", line: 12, image: "${registry}/shop/api" },
      { path: "compose.yml", name: "picked", line: 14, image: "${image:-postgres:16}" },
      { path: "compose.yml", name: "pinned", line: 16, image: "docker.io/library/redis" },
    ]);
  });
  it("look like a local test tool by image, by profiles that are all for development, or by the file's name", () => {
    const why = (files: Record<string, string>) => Object.fromEntries(parts(files).map((p) => [p.name, p.devOnly]));
    expect(
      why({
        "compose.yml": [
          "services:",
          "  mail:\n    image: schickling/mailcatcher",
          "  db:\n    image: postgres:16",
          "  shell:\n    image: acme/shell\n    profiles: [tools]",
          "  both:\n    image: acme/both\n    profiles:\n      - dev\n      - prod",
        ].join("\n"),
      }),
    ).toEqual({ mail: "image", db: undefined, shell: "profile", both: undefined });
    for (const name of ["docker-compose.dev.yml", "compose.override.yaml", "docker-compose-local.yml", "compose.test.yml"]) {
      // A database in such a file says that the system uses one.
      expect(why({ [name]: "services:\n  seed:\n    image: acme/seed\n  db:\n    image: postgres:16\n" }), name).toEqual({ seed: "file", db: undefined });
    }
    expect(why({ "docker-compose.prod.yml": "services:\n  seed:\n    image: acme/seed\n" })).toEqual({ seed: undefined });
  });
  it("know the images of test tools", () => {
    const tools = [
      "schickling/mailcatcher",
      "adminer:4",
      "dpage/pgadmin4",
      "docker.io/axllent/mailpit:v1",
      "selenium/standalone-chrome:4",
      "localstack/localstack",
      "minio/mc",
      "mcr.microsoft.com/azure-storage/azurite",
    ];
    for (const image of tools) expect(isDevOnlyImage(imageName(image)), image).toBe(true);
    for (const image of ["minio/minio", "postgres:16", "acme/myadminer", "acme/selenium", "redis"]) expect(isDevOnlyImage(imageName(image)), image).toBe(false);
  });
});

describe("compose links", () => {
  const compose = (env: string[], extra = "") =>
    [
      "services:",
      "  api:",
      "    image: acme/api",
      "    environment:",
      ...env.map((e) => `      ${e}`),
      extra,
      "  db:",
      "    image: postgres",
      "  mq-1:",
      "    image: nats",
      "  mq-2:",
      "    image: nats",
    ]
      .filter(Boolean)
      .join("\n");
  const links = (env: string[], extra?: string) => more({ "compose.yml": compose(env, extra) }).composeLinks.map((l) => [l.from, l.to, l.by, l.variable, l.scheme]);
  it("come from depends_on in each form, with the line of the entry", () => {
    const list = more({
      "compose.yml": "services:\n  a:\n    depends_on: [b, c]\n  b:\n    depends_on:\n      - c\n      - gone\n      - b\n  c:\n    depends_on:\n      a:\n        condition: service_healthy\n",
    }).composeLinks;
    expect(list.map((l) => [l.line, l.from, l.to])).toEqual([
      [3, "a", "b"],
      [3, "a", "c"],
      [6, "b", "c"],
      [11, "c", "a"],
    ]);
  });
  it("come from the host of an address, with its scheme, and from host:port", () => {
    expect(
      links([
        "- DATABASE_URL=postgres://shop:p@ss@db:5432/shop",
        "- JDBC=jdbc:postgresql://db/shop",
        "- BROKERS=mq-1:4222,mq-2:4222",
        "- NATS=nats://mq-1:4222,mq-2:4222",
        "- HOOK=https://api.stripe.com/db",
        "- SELF=http://api:80",
      ]),
    ).toEqual([
      ["api", "db", "env", "DATABASE_URL", "postgres"],
      ["api", "db", "env", "JDBC", "postgresql"],
      ["api", "mq-1", "env", "BROKERS", undefined],
      ["api", "mq-2", "env", "BROKERS", undefined],
      ["api", "mq-1", "env", "NATS", "nats"],
      ["api", "mq-2", "env", "NATS", "nats"],
    ]);
  });
  it("take a word alone only from a name that asks for a host, and never from one that asks for a secret", () => {
    expect(links(["DB_HOST: db", "CACHE_SERVER: mq-1", "POSTGRES_USER: db", "MODE: db"])).toEqual([
      ["api", "db", "env", "DB_HOST", undefined],
      ["api", "mq-1", "env", "CACHE_SERVER", undefined],
    ]);
    expect(links(["POSTGRES_PASSWORD: db", "TOKEN_HOST: db"])).toEqual([]);
    expect(links(["SESSION_STORE: redis://mq-1"])).toEqual([["api", "mq-1", "env", "SESSION_STORE", "redis"]]);
  });
  it("never keep the value", () => {
    const text = JSON.stringify(scan({ "compose.yml": compose(["DATABASE_URL: postgres://shop:hunter2-planted@db:5432/shop?x=tok-planted"]) }));
    expect(text).toContain('"scheme":"postgres"');
    for (const secret of ["planted", "5432"]) expect(text).not.toContain(secret);
  });
});

describe("a secret in a text of a fact", () => {
  it("a build address is not kept, and gives no folder and no container root", () => {
    const at = (build: string) => {
      const ev = scan({ "compose.yml": `services:\n  api:\n    build: ${build}\n`, ...two("shop") });
      expect(components(ev), build).toEqual(["shop"]); // the code folder is the root
      expect(additionsOf(ev).inputs.roots).toEqual(["."]);
      expect(additionsOf(ev).composeParts[0]).toEqual({ path: "compose.yml", name: "api", line: 2 });
      return [ev.facts.find((f) => f.kind === "compose-service")!.detail, JSON.stringify(ev)] as const;
    };
    for (const build of [`https://user:${TOKEN}@github.com/acme/api.git`, `git@github.com:acme/api.git#${TOKEN}`, "https://github.com/acme/api.git"]) {
      const [detail, text] = at(build);
      expect(detail).toBe("build=(an address, not kept)");
      expect(text).not.toContain(TOKEN);
      expect(text).not.toContain("github.com");
    }
  });
  it("an image, a base image, a main file, a handler and a script target are not kept, and stay as they were otherwise", () => {
    const files = (secret: string) => ({
      "compose.yml": `services:\n  api:\n    image: acme/api:${secret}\n`,
      "a/Dockerfile": `FROM acme/base:${secret}\nEXPOSE 80\n`,
      "b/package.json": json({ name: "b", main: `${secret}.js`, scripts: { start: "x" } }),
      "c/serverless.yml": `functions:\n  hello:\n    handler: ${secret}\n`,
      "d/pyproject.toml": `[project.scripts]\nrun = "${secret}"\n`,
    });
    const details = (secret: string) =>
      scan(files(secret))
        .facts.filter((f) => f.level === "c2")
        .map((f) => f.detail);
    expect(details(TOKEN)).toEqual(["image=(not kept)", "from=(not kept); expose=80", "main=(not kept); scripts.start", "(not kept)", "handler=(not kept)"]);
    expect(details("plain")).toEqual(["image=acme/api:plain", "from=acme/base:plain; expose=80", "main=plain.js; scripts.start", "plain", "handler=plain"]);
    expect(JSON.stringify(scan(files(TOKEN)))).not.toContain(TOKEN);
  });
  it("a script target whose module is called after a token is no secret", () => {
    const ev = scan({ "pyproject.toml": '[project.scripts]\nrun = "shop.token:refresh_token1"\n' });
    expect(ev.facts.find((f) => f.kind === "python-script")!.detail).toBe("shop.token:refresh_token1");
  });
});

describe("the owners file", () => {
  it("gives the rules of the first of .github/, the code folder and docs/, in file order", () => {
    const text = "# owners\n*  @acme/all  dev@acme.io # all\n/docs/\n/api/ @acme/api\n/typo/ acme/api\n/my\\ files/ @acme/x\n";
    const rules = [
      { path: ".github/CODEOWNERS", line: 2, pattern: "*", owners: ["@acme/all", "dev@acme.io"] },
      { path: ".github/CODEOWNERS", line: 3, pattern: "/docs/", owners: [] },
      { path: ".github/CODEOWNERS", line: 4, pattern: "/api/", owners: ["@acme/api"] },
      { path: ".github/CODEOWNERS", line: 6, pattern: "/my\\ files/", owners: ["@acme/x"] },
    ];
    expect(more({ ".github/CODEOWNERS": text, CODEOWNERS: "* @other\n", "docs/CODEOWNERS": "* @third\n" }).ownerRules).toEqual(rules);
    expect(more({ CODEOWNERS: "* @other\n", "docs/CODEOWNERS": "* @third\n" }).ownerRules.map((r) => r.owners)).toEqual([["@other"]]);
    expect(more({ "docs/CODEOWNERS": "* @third\n" }).ownerRules).toHaveLength(1);
  });
  it("says which patterns are too long, keeps the last 2,000 rules, and none when one looks like a secret", () => {
    const long = scan({ CODEOWNERS: `/${"a".repeat(300)} @x\n/b/ @y\n` });
    expect(additionsOf(long).ownerRules.map((r) => r.line)).toEqual([2]);
    expect(long.notParsed).toEqual([{ path: "CODEOWNERS", reason: "not read: a pattern over 300 characters (line 1)" }]);
    const many = scan({ CODEOWNERS: Array.from({ length: 2001 }, (_, i) => `/s${i}/ @x\n`).join("") });
    expect(additionsOf(many).ownerRules.map((r) => r.line)).toEqual(Array.from({ length: 2000 }, (_, i) => i + 2));
    expect(many.limits).toEqual([{ kind: "ownerRules", detail: "owner rules (the first ones): 1 more is not listed" }]);
    const secret = scan({ CODEOWNERS: `* @x\n/${TOKEN}/ @y\n` });
    expect(additionsOf(secret).ownerRules).toEqual([]);
    expect(secret.notParsed).toHaveLength(1);
  });
  const rules = (...lines: string[]) => readOwnerRules(lines.join("\n"), "CODEOWNERS").rules;
  const ownerOf = (folder: string, ...lines: string[]) => ownersOf(rules(...lines), folder)?.owners[0] ?? null;
  it("names a folder's owner by the last rule that matches", () => {
    expect(ownersOf(rules("* @all", "/api/ @api", "/api/pay/ @pay"), "api/pay/card")).toEqual({ owners: ["@pay"], path: "CODEOWNERS", line: 3, pattern: "/api/pay/" });
    expect(ownerOf("api/orders", "* @all", "/api/ @api", "/api/pay/ @pay")).toBe("@api");
    expect(ownerOf("web", "* @all", "/api/ @api")).toBe("@all");
    expect(ownerOf("api", "/api/ @api", "* @all")).toBe("@all");
    // A rule with no owner takes them away.
    expect(ownerOf("api/gen", "/api/ @api", "/api/gen")).toBeNull();
    expect(ownerOf("api", "/web/ @web")).toBeNull();
  });
  it("gives a line of a section that names nobody to the owners of its heading", () => {
    const file = ["* @all", "[Back end] @api @ops # who knows", "/api/", "/api/pay/ @pay", "^[Docs][2]", "/docs/", "[Web] @web", "/web/"];
    expect(rules(...file).map((r) => [r.pattern, r.owners])).toEqual([
      ["*", ["@all"]],
      ["/api/", ["@api", "@ops"]],
      ["/api/pay/", ["@pay"]],
      ["/docs/", []],
      ["/web/", ["@web"]],
    ]);
    expect(["api/x", "api/pay", "docs", "web", "lib"].map((f) => ownerOf(f, ...file))).toEqual(["@api", "@pay", null, "@web", "@all"]);
    const t = performance.now();
    readOwnerRules(`${"[".repeat(50_000)}\n${"[a]".repeat(20_000)}\n[a]${" ".repeat(50_000)}`, "CODEOWNERS");
    expect(performance.now() - t).toBeLessThan(1000 * scaleFactor);
  });
  it.each([
    // pattern, folders it decides, folders it does not
    ["/api/", ["api", "api/x"], ["lib/api", ".", "apis"]],
    ["/api", ["api", "api/x"], ["lib/api"]],
    ["api/", ["api", "lib/api", "lib/api/x"], ["apis"]],
    ["api/pay", ["api/pay", "api/pay/x"], ["lib/api/pay", "api"]],
    ["*", [".", "a", "a/b"], []],
    ["**", [".", "a", "a/b"], []],
    ["/*", ["."], ["a", "a/b"]],
    ["*/", ["a", "a/b"], ["."]],
    ["docs/*", ["docs"], ["docs/a", ".", "x/docs"]],
    ["docs/**", ["docs", "docs/a", "docs/a/b"], ["."]],
    ["/docs/**/*", ["docs", "docs/a/b"], ["x"]],
    ["**/logs", ["logs", "a/b/logs", "a/logs/x"], ["a"]],
    ["/apps/*/src/", ["apps/web/src", "apps/web/src/x"], ["apps/src", "apps/a/b/src"]],
    ["/apps/**/src", ["apps/src", "apps/a/b/src/x"], ["apps/a"]],
    ["/pay-?", ["pay-a", "pay-b/x"], ["pay-", "pay-ab"]],
    ["*.sql", [], [".", "db"]],
    ["/", [], [".", "a"]],
    ["/my\\ files/", ["my files"], ["my"]],
  ] as [string, string[], string[]][])("%s", (pattern, yes, no) => {
    expect(yes.filter((f) => ownerOf(f, `${pattern} @x`) === null)).toEqual([]);
    expect(no.filter((f) => ownerOf(f, `${pattern} @x`) !== null)).toEqual([]);
  });
  it("matches 2,000 patterns made to be slow", () => {
    const folder = `${"a".repeat(100)}/${"a".repeat(100)}/${"a".repeat(100)}`;
    for (const piece of ["*a", "a*", "**/a*/", "?*", "**/"]) {
      const slow = Array.from({ length: 2000 }, (_, i) => ({ path: "CODEOWNERS", line: i + 1, pattern: `${piece.repeat(Math.floor(290 / piece.length))}b${i}`, owners: ["@x"] }));
      const t = performance.now();
      for (let i = 0; i < 10; i++) expect(ownersOf(slow, folder)).toBeNull();
      expect(performance.now() - t, piece).toBeLessThan(1000 * scaleFactor);
    }
  });
});

describe("what manifests say", () => {
  it("is a name and a description, at the manifest's path", () => {
    expect(
      more({
        "package.json": json({ name: "shop", description: " Sells\n books. " }),
        "a/pyproject.toml": '[tool.poetry]\nname = "core" # the core\ndescription = """\nReads and\nwrites orders."""\n[tool.other]\nname = "no"\n',
        "b/Cargo.toml": '[package]\nname = \'cart\'\ndescription = "The \\"cart\\"."\n[[bin]]\nname = "no"\n',
        "c/go.mod": "// Deprecated: no\nmodule example.com/shop/pay\n",
        "d/pom.xml": "<project><parent><artifactId>no</artifactId></parent><artifactId>mail</artifactId><description>Mail &amp; text messages</description></project>",
        "e/composer.json": json({ name: "acme/tax", description: "Taxes" }),
        "f/Web.csproj": "<Project><PropertyGroup><Description>The shop</Description></PropertyGroup></Project>",
        "g/Api.csproj": "<Project><PropertyGroup><AssemblyName>Acme.Api</AssemblyName></PropertyGroup></Project>",
        "settings.gradle": 'rootProject.name = "shop-jvm"\n',
        "h/build.gradle": "description = 'Prints labels'\nsubprojects {\n  description = 'no'\n}\n",
        "i/package.json": "{}",
      }).packages,
    ).toEqual([
      { path: "a/pyproject.toml", ecosystem: "pypi", name: "core", description: "Reads and writes orders." },
      { path: "b/Cargo.toml", ecosystem: "cargo", name: "cart", description: 'The "cart".' },
      { path: "c/go.mod", ecosystem: "go", name: "example.com/shop/pay" },
      { path: "d/pom.xml", ecosystem: "maven", name: "mail", description: "Mail & text messages" },
      { path: "e/composer.json", ecosystem: "composer", name: "acme/tax", description: "Taxes" },
      { path: "f/Web.csproj", ecosystem: "nuget", name: "Web", description: "The shop" },
      { path: "g/Api.csproj", ecosystem: "nuget", name: "Acme.Api" },
      { path: "h/build.gradle", ecosystem: "maven", description: "Prints labels" },
      { path: "package.json", ecosystem: "npm", name: "shop", description: "Sells books." },
      { path: "settings.gradle", ecosystem: "maven", name: "shop-jvm" },
    ]);
  });
  it("is checked for secrets as a whole, then cut", () => {
    const words = "The shop sells books to many people. ".repeat(20);
    const [cut] = more({ "package.json": json({ name: "shop", description: words }) }).packages;
    expect(cut!.description!.length).toBeLessThanOrEqual(300);
    expect(words.startsWith(cut!.description!)).toBe(true);
    expect(cut!.description).toMatch(/people\.$/);
    // The secret stands behind the cut.
    expect(more({ "package.json": json({ name: "shop", description: `${words} ${TOKEN}` }) }).packages).toEqual([{ path: "package.json", ecosystem: "npm", name: "shop" }]);
    expect(more({ "package.json": json({ name: "x".repeat(201), description: "y" }) }).packages).toEqual([{ path: "package.json", ecosystem: "npm", description: "y" }]);
  });
});

describe("the first paragraph of a README", () => {
  const read = (...lines: string[]) => readReadme(lines.join("\n"));
  const prose = "The shop sells books.";
  it("skips front matter, headings, badges, links alone, HTML, code, lists, tables and quotes", () => {
    const before: [string, string[]][] = [
      ["front matter", ["---", "title: The best shop ever", "---"]],
      ["a heading", ["# The best shop ever"]],
      ["an underlined heading", ["The best shop ever", "=========="]],
      ["badges", ["[![CI passing now](https://x/a.svg)](https://x) ![and one more](b.svg)"]],
      ["links alone", ["[Read the docs](https://x) | [See the site](https://y) · [Chat][1]", "", "[1]: https://z what it says"]],
      ["HTML", ['<p align="center">', "  The best shop ever", "</p>", ""]],
      ["a comment", ["<!-- The best shop", "ever -->"]],
      ["pre", ["<pre>", "The best shop", "", "ever made here", "</pre>"]],
      ["a fence", ["```sh", "run the shop now", "", "and then again now", "```"]],
      ["indented code", ["    run the shop now", ""]],
      ["a list", ["- The best shop ever", "  and it goes on", "", "  and on in the list", ""]],
      ["a numbered list", ["1. The best shop ever", ""]],
      ["a table", ["| The best | shop ever |", "|---|---|", "| one two | three |", ""]],
      ["a table without outer lines", ["The best | shop ever", "--- | ---", "one two | three", ""]],
      ["a rule", ["* * *"]],
      ["a quote of two lines", ["> The best shop", "> ever made", ""]],
      ["a note", ["> [!NOTE] The best shop ever", ""]],
      ["a table of contents", ["**Table of Contents** *generated with a tool*", ""]],
      ["a word or two", ["Work in-progress", ""]],
    ];
    for (const [what, lines] of before) expect(read(...lines, prose, "", "More of it here."), what).toEqual({ line: lines.length + 1, text: prose });
  });
  it("joins the lines of the paragraph and leaves its marks as they stand", () => {
    expect(read("# Shop", "The **shop** sells", "  [books](https://x)  and `more`.", "## Next")).toEqual({ line: 2, text: "The **shop** sells [books](https://x) and `more`." });
    expect(read("> A shop for books.", "", "Not this one here.")).toEqual({ line: 1, text: "A shop for books." });
    expect(read("本を売るお店のサービスです。")).toEqual({ line: 1, text: "本を売るお店のサービスです。" });
    expect(read("# Shop", "", "- a list of things")).toBeNull();
    expect(readReadme("")).toBeNull();
  });
  it("is stored with its line, at most 300 characters, and not with a secret in it", () => {
    const long = "The shop sells books and ships them to many countries, ".repeat(10).trim();
    const list = more({
      "README.md": `# Shop\r\n\r\n${long}\r\n`,
      "api/readme.markdown": "The API of the shop.\n",
      "web/README.md": `The token is ${TOKEN} for now.\n\nThe page of the shop.\n`,
      "docs/other.md": `${prose}\n`,
    }).readmes;
    expect(list.map((r) => [r.path, r.line])).toEqual([
      ["README.md", 3],
      ["api/readme.markdown", 1],
    ]);
    expect(list[0]!.text.length).toBeLessThanOrEqual(300);
    expect(long.startsWith(list[0]!.text)).toBe(true);
    expect(long[list[0]!.text.length]).toBe(" "); // cut behind a word
  });
  it("is looked for in the first 64 KB, in linear time", () => {
    expect(read("- a\n".repeat(20_000), prose)).toBeNull();
    for (const piece of [" ", "[", "[a](", "[a][", "![", "<", "<!--\n", "`", "```\n", "> \n", "- \n", "* ", "|\n", "a\n---\n", "a b c\n", "=\n", "1. ", "\\"]) {
      const t = performance.now();
      readReadme(piece.repeat(1_000_000 / piece.length));
      expect(performance.now() - t, piece).toBeLessThan(500 * scaleFactor);
    }
  });
});

describe("folders left out of the components by name", () => {
  it("are listed with the name, the root and their source files, and give no component and no line", () => {
    const ev = scan({
      "svc/Dockerfile": "FROM x\n",
      ...two("svc/orders", "svc/billing", "svc/Tests", "svc/docs/site"),
      "svc/Tests/a.py": "from svc.orders import a\n",
      "svc/orders/a.py": "from svc.billing import a\n",
      "svc/orders/tests/one.py": "from svc.billing import b\n",
    });
    expect(components(ev)).toEqual(["svc/billing", "svc/orders"]);
    expect(additionsOf(ev).skippedComponents).toEqual([
      { path: "svc/Tests", segment: "Tests", root: "svc", files: 2 },
      { path: "svc/docs/site", segment: "docs", root: "svc", files: 2 },
    ]);
    // Neither the tests nor the one file in orders/tests draw a line; the files themselves are still evidence.
    const edge = ev.imports.find(([from]) => from === "svc/orders")!;
    expect(ev.imports).toEqual([edge]);
    expect(additionsOf(ev).importExamples).toEqual([["svc/orders", "svc/billing", "svc/orders/a.py", 1, "a"]]);
    expect(ev.facts.some((f) => f.path === "svc/orders/tests/one.py")).toBe(true);
  });
  it("only count below the container root, and com/example is a package", () => {
    const at = (...dirs: string[]) => scan({ ...two(...dirs), "examples/shop/Dockerfile": "FROM x\n" });
    expect(components(at("examples/shop/cart", "examples/shop/pay"))).toEqual(["examples/shop/cart", "examples/shop/pay"]);
    const java = (pkg: string) => Object.fromEntries(["orders", "pay"].flatMap((d) => ["A", "B"].map((n) => [`src/main/java/${pkg}/${d}/${n}.java`, `class ${n} {}\n`])));
    expect(components(scan(java("com/example/shop")))).toEqual(["src/main/java/com/example/shop/orders", "src/main/java/com/example/shop/pay"]);
    expect(components(scan(java("com/examples/shop")))).toEqual([]);
    expect(components(scan(java("app/example/shop")))).toEqual([]);
  });
  it("are listed where no container is above them too, counted from the code folder", () => {
    const files = two("src/a", "scripts", "tests/unit", "tests/unit/deep", "web", "web/tests/e2e", "examples/shop/cart", "examples/shop/tests/x");
    const ev = scan(files, { containerRoots: ["src", "examples/shop"] });
    // A folder that belongs to no container and has another name is no component, and is asked about as a part (C2).
    expect(components(ev)).toEqual(["examples/shop/cart", "src/a"]);
    expect(additionsOf(ev).skippedComponents).toEqual([
      { path: "examples/shop/tests/x", segment: "tests", root: "examples/shop", files: 2 },
      { path: "scripts", segment: "scripts", root: ".", files: 2 },
      { path: "tests/unit", segment: "tests", root: ".", files: 2 },
    ]);
    // The last two were in the list before there was a container, with the same root.
    const before = additionsOf(scan(files)).skippedComponents.map((s) => `${s.path} ${s.root}`);
    expect(before).toEqual(["examples/shop/cart .", "scripts .", "tests/unit ."]);
    const back = additionsOf(scan(files, { containerRoots: ["src", "examples/shop"], addBack: ["tests"] }));
    expect(back.skippedComponents.map((s) => s.path)).toEqual(["examples/shop/tests/x", "scripts"]);
  });
  it("come back with what is below them when a person adds them back", () => {
    const files = two("tests/unit", "tests/fixtures", "docs", "shop");
    const ev = scan(files, { addBack: ["tests"] });
    expect(components(ev)).toEqual(["shop", "tests/fixtures", "tests/unit"]);
    expect(additionsOf(ev).skippedComponents.map((s) => s.path)).toEqual(["docs"]);
    expect(additionsOf(ev).inputs.addBack).toEqual(["tests"]);
    expect(components(scan(files, { addBack: ["tests/unit"] }))).toEqual(["shop", "tests/unit"]);
  });
  it("are not counted as folders that lie too deep", () => {
    const ev = scan({ "app/Main.py": "x\n", "app/v1/One.py": "x\n", ...two("app/v1/tests", "app/v1/tests/deep/er") });
    expect(ev.limits).toEqual([]);
  });
});

describe("the container roots", () => {
  it('can hold the code folder ("" or ".") beside others, and another container\'s root is no component', () => {
    const files = { ...two("api", "api/orders", "web", "tools/gen"), "api/orders/a.py": "from web import a\n" };
    for (const top of ["", "."]) {
      const ev = scan(files, { containerRoots: [top, "api/"] });
      expect(components(ev)).toEqual(["api/orders", "tools/gen", "web"]);
      expect(ev.facts.find((f) => f.name === "web")!.detail).toMatch(/container root \.$/);
      expect(additionsOf(ev).inputs.roots).toEqual([".", "api"]);
    }
  });
  it("end what a component above them holds", () => {
    // jobs is a container inside shop, whose files are none of shop/a's.
    const files = { ...two("shop/a", "shop/a/jobs", "shop/b"), "shop/a/jobs/a.py": "from shop.b import a\n" };
    expect(scan(files, { containerRoots: ["shop"] }).imports.map(([a, b]) => [a, b])).toContainEqual(["shop/a/jobs", "shop/b"]);
    expect(scan(files, { containerRoots: ["shop", "shop/a/jobs"] }).imports).toEqual([]);
  });
  it("are in the inputs as they were used, with the base of the intake", () => {
    const ev = scan({ "api/Dockerfile": "FROM x\n", "api/a.py": "x\n" }, {}, (i) => void (i.mustNotOpen = ["keys"]));
    const intake = defaultIntake();
    expect(additionsOf(ev).inputs).toEqual({ ...scanInputs({ ...intake, mustNotOpen: ["keys"] }, ["api"], []) });
    expect(additionsOf(ev).inputs.base).not.toBe(scanInputs(intake, ["api"], []).base);
  });
});

describe("import examples", () => {
  it("name the lowest file, then the lowest line, one for each entry of imports in the same order", () => {
    const ev = scan({
      ...two("a", "b", "c"),
      "a/b.py": "x = 1\nfrom c import b\nfrom b import b\nfrom b import a\n",
      "a/z.py": "from b import a\n",
    });
    expect(additionsOf(ev).importExamples).toEqual([
      ["a", "b", "a/b.py", 3, "b"],
      ["a", "c", "a/b.py", 2, "b"],
    ]);
    expect(ev.imports.map(([from, to]) => [from, to])).toEqual(additionsOf(ev).importExamples.map(([from, to]) => [from, to]));
  });
});

describe("the evidence file", () => {
  it("holds the lists, the same bytes each time, and is of reader version 3", () => {
    const files = {
      ...two("a", "tests"),
      "a/a.py": "import b\n",
      "compose.yml": "services:\n  a:\n    build: a\n    depends_on: [b]\n  b:\n    image: redis\n",
      "README.md": "The shop sells books.\n",
      CODEOWNERS: "* @x\n",
      "package.json": json({ name: "x", dependencies: { y: "1" } }),
    };
    const dir = repo(files);
    const ev = scanRepo(new DiskCode(dir), defaultIntake());
    expect(READER_VERSION).toBe(3);
    expect(ev.reader).toBe(3);
    expect(JSON.stringify(scanRepo(new DiskCode(repo(files)), defaultIntake()))).toBe(JSON.stringify(ev));
    writeEvidence(dir, ev);
    expect(readEvidence(dir)).toEqual(ev);
  });
  it("has empty lists when there is no code folder, or nothing in it", () => {
    const empty = (root: string | null) => additionsOf(scanRepo(new DiskCode(root), defaultIntake(), { addBack: ["tests/"] }));
    expect(empty(null)).toEqual({ ...additionsOf({}), inputs: scanInputs(defaultIntake(), [], ["tests"]) });
    expect(empty(tmpDir())).toEqual({ ...additionsOf({}), inputs: scanInputs(defaultIntake(), ["."], ["tests"]) });
  });
});

describe("the readers on their own", () => {
  it("read what they share with the scan", () => {
    expect(tomlPackage('name = "no"\n[package]\nname.workspace = true\nname = "yes"\n', ["package"]).name).toBe("yes");
    expect(tomlPackage('[tool.poetry]\nname = "old"\ndescription = "Said"\n[project]\nname = "new"\n', ["project", "tool.poetry"])).toEqual({ name: "new", description: "Said" });
    expect(goModule('module "example.com/x"\n')).toBe("example.com/x");
    expect(goModule("modules x\n")).toBe("");
    expect([...composerPackage("{").dev]).toEqual([]);
    expect(readPom("<project><groupId>${g}</groupId><artifactId>a</artifactId></project>")!.group).toBe("");
    expect(readGradleBuild('description = "On ${x}"\n').description).toBe("");
    expect(readGemfile('group :test do\n  gem "a" if x\nend\nif y then z end\ngem "b"\n')).toEqual([
      { name: "a", line: 2, dev: true },
      { name: "b", line: 5 },
    ]);
  });
  it("take linear time on text made to be slow", () => {
    const run = (s: string) => s.repeat(500_000 / s.length);
    for (const s of ["group :a do\n", "end\n", "gem 'a', group: [", '[package]\ndescription = """\n', 'name = "\\', "module ", "\\ ", "a@.", " "].flatMap((p) => [
      run(p),
      `[package]\nname = "${run(p)}`,
      `gem "x"${run(p)}`,
      `* a@${run(".")}@`,
    ])) {
      const t = performance.now();
      readGemfile(s);
      tomlPackage(s, ["package"]);
      goModule(s);
      readOwnerRules(s, "CODEOWNERS");
      expect(performance.now() - t, s.slice(0, 20)).toBeLessThan(1000 * scaleFactor);
    }
  });
});
