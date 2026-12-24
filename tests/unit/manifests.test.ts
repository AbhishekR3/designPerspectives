/** Wave 5 part 5b: the pure readers of pom.xml, Gradle scripts and catalogs, Cargo.toml, Gemfile, composer.json and .NET project files, the Java module rules, and each reader on a hostile 100,000-character text. */
import { describe, expect, it } from "vitest";
import {
  catalogDeps,
  containerDetail,
  javaModules,
  moduleEntries,
  moduleName,
  moduleOf,
  readCargo,
  readComposerJson,
  readDotnetProject,
  readGemfile,
  readGradleBuild,
  readPom,
  readRootProjectName,
  readVersionCatalog,
  type ManifestDep,
} from "../../src/import/manifests.js";
import { scaleFactor } from "./largeModel.js";

const names = (deps: ManifestDep[]): string[] => deps.map((d) => d.name);

const POM = `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <parent>
    <groupId>org.acme</groupId>
    <artifactId>acme-parent</artifactId>
  </parent>
  <artifactId>shop</artifactId>
  <packaging>war</packaging>
  <properties>
    <start-class>shop.App</start-class>
  </properties>
  <dependencyManagement>
    <dependencies>
      <dependency><groupId>com.acme</groupId><artifactId>managed</artifactId></dependency>
    </dependencies>
  </dependencyManagement>
  <dependencies>
    <!-- <dependency><groupId>com.acme</groupId><artifactId>commented</artifactId></dependency> -->
    <dependency>
      <groupId>com.stripe</groupId>
      <artifactId>stripe-java</artifactId>
      <version>\${stripe.version}</version>
      <exclusions>
        <exclusion><groupId>com.acme</groupId><artifactId>excluded</artifactId></exclusion>
      </exclusions>
    </dependency>
    <dependency><groupId>\${project.groupId}</groupId><artifactId>sibling</artifactId></dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <artifactId>some-plugin</artifactId>
        <dependencies>
          <dependency><groupId>com.acme</groupId><artifactId>of-a-plugin</artifactId></dependency>
        </dependencies>
      </plugin>
    </plugins>
  </build>
</project>
`;

describe("pom.xml", () => {
  it("reads the project's own dependencies, artifact ID, packaging and main class", () => {
    const pom = readPom(POM)!;
    expect(pom.artifactId).toBe("shop");
    expect(pom.war).toBe(true);
    expect(pom.mainClass).toBe("shop.App");
    expect(pom.deps).toEqual([{ name: "com.stripe:stripe-java", line: 19 }]);
    expect(pom.notes).toEqual(["1 dependencies without a plain groupId and artifactId (a property?): not read"]);
  });
  it("skips a main class given as a property and takes none from a parent project", () => {
    const main = "<build><plugins><plugin><configuration><mainClass>${start-class}</mainClass></configuration></plugin></plugins></build>";
    expect(readPom(`<project><artifactId>a</artifactId>${main}</project>`)!.mainClass).toBe("");
    expect(readPom(`<project><packaging>pom</packaging><properties><start-class>shop.App</start-class></properties></project>`)!.mainClass).toBe("");
  });
  it("is null without a project element, and says when it stopped early", () => {
    expect(readPom("<settings/>")).toBeNull();
    expect(readPom("<project><artifactId>a</artifactId>")!.notes).toEqual(["read in part: an element is not closed"]);
  });
});

const GRADLE = `
plugins {
  id 'war'
  id("org.springframework.boot") version "3.2.0"
  id 'application' apply false
}
buildscript {
  dependencies { classpath "com.acme:build-tool:1" }
}
repositories { maven { url "https://repo.example.org/maven" } }
dependencies {
  // implementation "com.acme:commented:1"
  /* implementation "com.acme:block:1"
     implementation "com.acme:block2:1" */
  implementation "com.stripe:stripe-java:\${stripeVersion}"
  api('io.sentry:sentry:7.0.0') { exclude group: "com.acme", module: "x" }
  implementation platform("com.google.cloud:libraries-bom:26.0.0")
  testImplementation group: 'com.twilio.sdk', name: 'twilio', version: '9.0.0'
  runtimeOnly(
    "com.sendgrid:sendgrid-java:4.0.0"
  )
  implementation project(":core")
  implementation libs.stripe.java
  implementation(libs.sentry.get())
  implementation libs.bundles.web
  constraints { implementation "com.acme:constrained:1" }
}
application {
  mainClass = 'shop.App'
}
`;

describe("Gradle", () => {
  it("reads coordinates, the map form, platform(), catalog names, the war plugin and the main class", () => {
    const g = readGradleBuild(GRADLE);
    expect(names(g.deps)).toEqual(["com.stripe:stripe-java", "io.sentry:sentry", "com.google.cloud:libraries-bom", "com.twilio.sdk:twilio", "com.sendgrid:sendgrid-java"]);
    expect(g.deps[0]!.line).toBe(15);
    expect(g.catalogRefs.map((r) => r.ref)).toEqual(["stripe.java", "sentry"]);
    expect(g.war).toBe(true);
    expect(g.mainClass).toBe("shop.App");
  });
  it("reads the Kotlin forms and leaves a plugin set for subprojects alone", () => {
    const g = readGradleBuild('plugins {\n  `application`\n}\napplication {\n  mainClass.set("shop.MainKt")\n}\nsubprojects {\n  apply plugin: "war"\n}\n');
    expect(g.war).toBe(false);
    expect(g.mainClass).toBe("shop.MainKt");
    expect(readGradleBuild('apply plugin: "war"\nmainClassName = "shop.Old"\n')).toMatchObject({ war: true, mainClass: "shop.Old" });
  });
  it("reads the root project's name from the settings", () => {
    expect(readRootProjectName('include ":a"\nrootProject.name = "shop"\n// rootProject.name = "no"\n')).toBe("shop");
    expect(readRootProjectName('rootProject.name = "shop-${suffix}"\n')).toBe("");
  });
  it("resolves catalog names with -, _ and . taken as the same", () => {
    const catalog = readVersionCatalog(`
[versions]
stripe = "1.0.0"
[libraries]
stripe-java = "com.stripe:stripe-java:1.0.0"
sentry_spring = { module = "io.sentry:sentry-spring-boot", version.ref = "sentry" } # comment
twilio = { group = "com.twilio.sdk", name = "twilio" }
# commented = "com.acme:commented:1"
[plugins]
boot = { id = "org.springframework.boot" }
`);
    const refs = ["stripe.java", "sentry.spring", "twilio", "boot", "commented"].map((ref, i) => ({ ref, line: i + 1 }));
    expect(catalogDeps(refs, catalog)).toEqual({
      deps: [
        { name: "com.stripe:stripe-java", line: 1 },
        { name: "io.sentry:sentry-spring-boot", line: 2 },
        { name: "com.twilio.sdk:twilio", line: 3 },
      ],
      missing: ["boot", "commented"],
    });
  });
});

describe("Cargo.toml", () => {
  it("reads every dependency table, the package name of a renamed one included", () => {
    const deps = readCargo(`
[package]
name = "shop"
[dependencies]
serde = { version = "1", features = ["derive"] }
payments = { package = "async-stripe", version = "0.1" }
tokio.workspace = true
other.package = "renamed"
# commented = "1"
[dev-dependencies]
mockito = "1"
[build-dependencies]
cc = "1"
[workspace.dependencies]
sentry = "0.3"
[target.'cfg(windows)'.dependencies]
winapi = "0.3"
[dependencies.tracker]
package = "posthog-rs"
[target.x86_64.dependencies.hf-hub]
version = "0.3"
[features]
default = ["serde"]
[patch.crates-io.dependencies]
no = "1"
`);
    expect(names(deps)).toEqual(["serde", "async-stripe", "tokio", "renamed", "mockito", "cc", "sentry", "winapi", "posthog-rs", "hf-hub"]);
    expect(deps[0]!.line).toBe(5);
  });
});

describe("Gemfile and composer.json", () => {
  it('reads gem "x" lines', () => {
    const deps = readGemfile('source "https://rubygems.org"\ngemspec\ngem "stripe", "~> 10"\n  gem(\'sentry-ruby\') if ENV["X"]\n# gem "no"\n=begin\ngem "no2"\n=end\n');
    expect(deps).toEqual([
      { name: "stripe", line: 3 },
      { name: "sentry-ruby", line: 4 },
    ]);
  });
  it("a block that opens behind a value ends with its own end, not with that of the group around it", () => {
    const deps = readGemfile('group :test do\n  version = if ENV["NEXT"]\n    "2"\n  else\n    "1"\n  end\n  gem "rspec", version\nend\nx ||= begin\n  1\nend\ngem "stripe"\n');
    expect(deps).toEqual([
      { name: "rspec", line: 7, dev: true },
      { name: "stripe", line: 12 },
    ]);
  });
  it("reads require and require-dev, not PHP and its extensions", () => {
    const text = '{\n  "require": { "php": ">=8", "ext-json": "*", "lib-curl": "*",\n    "stripe/stripe-php": "^10" },\n  "require-dev": {\n    "sentry\\/sentry": "4" }\n}';
    expect(readComposerJson(text)).toEqual([
      { name: "stripe/stripe-php", line: 3 },
      { name: "sentry/sentry", line: 5 },
    ]);
    expect(readComposerJson("{")).toBeNull();
    expect(readComposerJson("[]")).toBeNull();
  });
});

describe(".NET project files", () => {
  it("reads PackageReference Include, not a commented one", () => {
    const { deps, notes } = readDotnetProject(`<Project Sdk="Microsoft.NET.Sdk">
  <ItemGroup>
    <!-- <PackageReference Include="Commented" /> -->
    <PackageReference Include="Stripe.net" Version="43.0.0" />
    <PackageReference Condition="'$(A)' > '1'" Include='Sentry'><Version>4</Version></PackageReference>
    <PackageReference Include="$(PackageName)" />
    <PackageReference Update="Other" />
    <ProjectReference Include="../Core/Core.csproj" />
  </ItemGroup>
</Project>`);
    expect(deps).toEqual([
      { name: "Stripe.net", line: 4 },
      { name: "Sentry", line: 5 },
    ]);
    expect(notes).toEqual([]);
  });
});

describe("Java modules", () => {
  const modules = javaModules(["pom.xml", "core/pom.xml", "web/build.gradle", "web/build.gradle.kts", "web/src/App.java", "README.md"]);

  it("finds the module folders and the module of a file, by the nearest build file above it", () => {
    expect([...modules.values()].map((m) => `${m.dir}:${m.buildFile}:${m.tool}`)).toEqual([":pom.xml:maven", "core:core/pom.xml:maven", "web:web/build.gradle.kts:gradle"]);
    expect(moduleOf("web/src/main/java/App.java", modules)?.dir).toBe("web");
    expect(moduleOf("other/App.java", modules)?.dir).toBe("");
    expect(moduleOf("other/App.java", javaModules(["a/pom.xml"]))).toBeNull();
  });
  it("names a module by its artifact ID or folder", () => {
    expect([moduleName("a/b", "shop"), moduleName("a/b"), moduleName("", "", "root-name"), moduleName("")]).toEqual(["shop", "b", "root-name", "."]);
  });
  it("takes the first entry point in path order, and none from a test file", () => {
    const hits = [
      { path: "web/src/B.java", reason: "has a main method" },
      { path: "web/src/A.java", reason: "has a main method" },
      { path: "core/test/T.java", reason: "has a main method" },
    ];
    const entries = moduleEntries(hits, modules, (p) => p.includes("/test/"));
    expect([...entries].map(([dir, h]) => [dir, h.path])).toEqual([["web", "web/src/A.java"]]);
  });
  it("is a container as a war, with a named main class or with an entry point; else a library", () => {
    const entry = { path: "src/App.java", reason: "has a main method" };
    expect(containerDetail("maven", { war: true, mainClass: "shop.App" }, entry)).toBe("maven module; packaging war");
    expect(containerDetail("gradle", { war: false, mainClass: "shop.App" }, entry)).toBe("gradle module; main class shop.App");
    expect(containerDetail("maven", { war: false, mainClass: "" }, entry)).toBe("maven module; src/App.java has a main method");
    expect(containerDetail("maven", { war: false, mainClass: "" }, null)).toBeNull();
  });
});

describe("hostile text", () => {
  const RUN = 100_000;
  const fill = (piece: string): string => piece.repeat(Math.ceil(RUN / piece.length));
  const hostile = (...pieces: string[]): string[] => [fill(" "), fill('"'), fill("'"), fill("\n"), fill(" \n"), ...pieces.map(fill)];
  function fast(inputs: string[], read: (s: string) => unknown): void {
    for (const s of inputs) {
      const t = performance.now();
      read(s);
      expect(performance.now() - t, `${s.slice(0, 16).replace(/\s/g, "_")}… (${s.length} characters)`).toBeLessThan(500 * scaleFactor);
    }
  }

  it("pom.xml", () => {
    const inputs = hostile("<dependency>", "<a", '<a "', "<", "<!--", "<![CDATA[", "</a>", "<a/>", "<a></b>");
    fast([...inputs, `<project><artifactId>${fill(" ")}x`, "<project><dependencies>" + fill("<dependency></dependency>")], readPom);
  });
  it("XML of the largest size, with no line end after its comments", () => {
    const MB = 1_000_000;
    const inputs = ["<!---->", "<![CDATA[]]>", "<!----><![CDATA[]]>"].map((piece) => "<project>" + piece.repeat(Math.floor(MB / piece.length)));
    fast(inputs, readPom);
    fast(inputs, readDotnetProject);
  });
  it(".NET project files", () => {
    fast([...hostile("<PackageReference", "<PackageReference Include="), `<PackageReference${fill(" Include")}/>`, `<PackageReference${fill(" ")}x/>`], readDotnetProject);
  });
  it("Gradle build and settings files", () => {
    const inputs = hostile("{", "}", "(", ",\n", "/*", "//", "a.", "mainClass ", "implementation ", "include ", "x{\n", "include(\n", 'include "a",\n');
    const starts = ["mainClass", "implementation", "implementation platform", "include", "rootProject.name", "apply plugin", "id"].map((w) => w + fill(" ") + "x");
    fast([...inputs, ...starts], readGradleBuild);
    fast([...inputs, ...starts, 'include "' + fill(":")], readRootProjectName);
  });
  it("version catalog", () => {
    fast([...hostile("[", "a = {", "a = { module =\n"), "[libraries]\na = " + fill("{ "), "[libraries]\n" + fill("a = {,,,, }\n"), "[libraries]\na" + fill(" ")], readVersionCatalog);
  });
  it("Cargo.toml", () => {
    const inputs = hostile("[", "[a.", "[dependencies.", "[target.a.dependencies]\n", "a.");
    fast([...inputs, "[" + fill("target.dependencies.") + "]", "[dependencies]\na = " + fill("{ "), "[dependencies]\n" + fill("a = {,,, }\n")], readCargo);
  });
  it("Gemfile", () => {
    fast([...hostile('gem "', "gem ("), "gem" + fill(" ") + "x"], readGemfile);
  });
  it("composer.json", () => {
    fast([...hostile("{", "["), `{"require":{"a/b":"${fill(" ")}"}}`, `{"require":{${Array.from({ length: 5000 }, (_, i) => `"v/p${i}":"1"`).join(",\n")}}}`], readComposerJson);
  });
});
