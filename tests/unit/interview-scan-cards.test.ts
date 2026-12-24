/** What the scan's lists mean for the interview's cards (Wave 15a, COD-17): the image of a Kubernetes workload, what counts as a database or a queue, what an import and a folder say of themselves, and the name a person gave the project. */

import { describe, expect, it } from "vitest";
import { KNOWN_SERVICES, STORE_TYPES, storeType } from "../../src/import/knownServices.js";
import type { KnownService } from "../../src/shared/types.js";
import {
  component,
  container,
  described,
  dockerfile,
  field,
  files,
  folders,
  imports,
  Interview,
  modelOf,
  outside,
  service,
  startedPackage,
  system,
  uses,
  valueIn,
  webhook,
  workload,
  type Piece,
} from "./interviewPlanFixture.js";

const K8S = "k8s/base.yaml";
/** C2 is asked once our system is in the model. */
const c2 = (pieces: Piece[]): Interview => new Interview(pieces, { model: modelOf(system("shop")) });
const saw = (i: Interview, id: string): string[] => i.card(id).saw.map((x) => x.text);

describe("Kubernetes workloads and their images", () => {
  const ferry = (more: Piece[] = []): Interview =>
    c2([
      files("booking/main.go", "booking/desk.go"),
      dockerfile("booking", "booking/Dockerfile"),
      workload("booking", K8S, "kind=Deployment", "ferry/booking"),
      workload("nightly-refunds", K8S, "kind=CronJob", "ferry/booking"),
      workload("postgres", K8S, "kind=StatefulSet", "postgres"),
      workload("kafka", K8S, "kind=StatefulSet", "bitnami/kafka"),
      ...more,
    ]);

  it("a known database or queue is asked about as one, with its product filled in", () => {
    const i = ferry();
    const db = i.card("c2:postgres");
    expect(db.question).toBe("Does postgres (postgres) belong to this system?");
    expect(db.choices.find((c) => c.key === "no")?.label).toBeTruthy();
    expect(valueIn(db, "technology")).toBe("PostgreSQL");
    expect(field(db, "provider")).toBeDefined();
    expect(valueIn(i.card("c2:kafka"), "technology")).toBe("Apache Kafka");
    expect(i.plan().proposals.get("c2:postgres")?.object).toMatchObject({ archType: "database", technologies: ["PostgreSQL"], codePaths: [] });
    expect(i.plan().proposals.get("c2:kafka")?.object?.archType).toBe("queue");
  });

  it("two workloads with one image of our own are one question; with it, one of them stays", () => {
    const i = ferry();
    const shared = i.card("c2:shared:image:ferry/booking");
    expect(shared.question).toBe("booking and nightly-refunds run from the same code. Are they one container?");
    expect(shared.saw.map((x) => [x.path, x.text])).toEqual([
      [K8S, "The workload booking of a Kubernetes file"],
      [K8S, "The workload nightly-refunds of a Kubernetes file"],
    ]);
    // Their own cards wait for the answer; those of the databases do not.
    expect(i.ids("c2")).not.toContain("c2:nightly-refunds");
    expect(i.ids("c2")).toContain("c2:postgres");
    i.say("c2:shared:image:ferry/booking", "one", { keep: "card:c2:booking" });
    expect(i.ids("c2")).toContain("c2:booking");
    expect(i.ids("c2")).not.toContain("c2:nightly-refunds");
    i.say("c2:shared:image:ferry/booking", "each");
    const own = i.card("c2:nightly-refunds");
    expect(own.question).toBe("Is nightly-refunds a part you deploy on its own?");
    expect(own.choices.map((c) => c.label)).toContain("No, it is not a part of its own");
  });

  it("two databases from one ready-made image are two databases", () => {
    const i = c2([files("api/a.ts"), workload("orders-db", K8S, "kind=StatefulSet", "postgres"), workload("users-db", K8S, "kind=StatefulSet", "docker.io/library/postgres")]);
    expect(i.ids("c2").filter((id) => id.startsWith("c2:shared:"))).toEqual([]);
    expect(i.ids("c2")).toEqual(expect.arrayContaining(["c2:orders-db", "c2:users-db"]));
  });

  it("services of one folder and the workload that runs their image are one group, asked once", () => {
    const app: Piece[] = [
      files("app/a.ts"),
      service("web", 3, { folder: "app" }),
      service("worker", 7, { folder: "app" }),
      workload("web", K8S, "kind=Deployment", "acme/app"),
      workload("worker", K8S, "kind=Deployment", "acme/app"),
    ];
    const cards = (more: Piece[]) =>
      c2([...app, ...more])
        .ids("c2")
        .filter((id) => id.startsWith("c2:shared:"));
    // The image says no more than the folder.
    expect(cards([])).toEqual(["c2:shared:app"]);
    expect(cards([workload("nightly", K8S, "kind=CronJob", "acme/app")])).toEqual(["c2:shared:image:acme/app"]);
    // A service of the folder that runs in no cluster: the folder's group stays, and two others of the image are a second one.
    const apart = [service("admin", 9, { folder: "app" }), workload("nightly", K8S, "kind=CronJob", "acme/app"), workload("hourly", K8S, "kind=CronJob", "acme/app")];
    expect(cards(apart).sort()).toEqual(["c2:shared:app", "c2:shared:image:acme/app"]);
  });

  it("a service that builds an image and the one that runs it are asked about once, and the part with the code would stay", () => {
    // By name the job stands before the service.
    const two = [service("web", 3, { folder: "services/web", image: "acme/web" }), service("cleanup", 9, { image: "acme/web" })];
    const i = c2([files("services/web/a.ts"), ...two]);
    const shared = i.card("c2:shared:image:acme/web");
    expect(shared.question).toBe("web and cleanup run from the same code. Are they one container?");
    expect(valueIn(shared, "one.keep")).toBe("card:c2:web");
    // Read in another order, it is the same question.
    expect(c2([files("services/web/a.ts"), ...two.reverse()]).card("c2:shared:image:acme/web")).toEqual(shared);
    i.say("c2:shared:image:acme/web", "one", { keep: "card:c2:web" });
    expect(i.ids("c2")).toContain("c2:web");
    expect(i.ids("c2")).not.toContain("c2:cleanup");
  });

  it("the part with the code would stay also when it runs in a cluster too", () => {
    const image = "acme/web";
    const jobs = workload("cleanup", K8S, "kind=CronJob", image);
    for (const pieces of [
      [service("web", 3, { folder: "services/web", image }), workload("web", K8S, "kind=Deployment", image), jobs],
      [service("web", 3, { folder: "services/web", image }), service("cleanup", 9, { image }), workload("web", K8S, "kind=Deployment", image)],
    ]) {
      const i = c2([files("services/web/a.ts"), ...pieces]);
      expect(valueIn(i.card("c2:shared:image:acme/web"), "one.keep")).toBe(i.ids("c2").includes("c2:services/web") ? "card:c2:services/web" : "card:c2:web");
    }
  });

  it("an image is known without its tag, so services built from two folders under one image name share nothing", () => {
    const built = [service("api", 3, { folder: "api", image: "acme/shop" }), service("web", 7, { folder: "web", image: "acme/shop" })];
    const cards = (more: Piece[]) => c2([files("api/a.ts", "web/a.ts"), ...built, ...more]);
    expect(cards([]).ids("c2")).toEqual(expect.arrayContaining(["c2:api", "c2:web"]));
    expect(
      cards([])
        .ids("c2")
        .filter((id) => id.startsWith("c2:shared:")),
    ).toEqual([]);
    // Those that only run it are still asked about, without the two.
    const jobs = cards([service("hourly", 11, { image: "acme/shop" }), service("nightly", 15, { image: "acme/shop" })]);
    expect(jobs.card("c2:shared:image:acme/shop").question).toBe("hourly and nightly run from the same code. Are they one container?");
  });

  it("only databases in the cluster: the code itself is asked about, as with a compose file", () => {
    const only = (image?: string) => c2([files("a.ts", "b.ts"), workload("db", K8S, "kind=StatefulSet", image)]).ids("c2");
    expect(only("postgres")).toContain("c2:ask:root");
    // A workload of its own, or one dp knows nothing of, runs the code.
    expect(only("acme/shop")).not.toContain("c2:ask:root");
    expect(only()).not.toContain("c2:ask:root");
  });
});

describe("what counts as a database, a cache, a queue or a file storage", () => {
  it.each([
    ["PostgreSQL", "database"],
    ["postgres:16", "database"],
    ["Apache Kafka 3.7", "queue"],
    ["kafka", "queue"],
    ["Redis", "cache"],
    ["MinIO", "storage"],
    ["Elasticsearch", "database"],
    ["Neo4j", "database"],
    ["Microsoft SQL Server 2022", "database"],
    ["SQLite", "database"],
    ["Amazon S3", "storage"],
    ["Google Cloud Storage", "storage"],
    ["Amazon SQS", "queue"],
    ["Algolia", undefined],
    ["Stripe", undefined],
    ["TypeScript", undefined],
    ["", undefined],
    ["日本語", undefined],
  ])("%s: %s", (technology, type) => {
    expect(storeType([technology])).toBe(type);
  });

  it("goes by the first technology: a part that uses a database is none", () => {
    expect(storeType(["PostgreSQL", "Amazon RDS"])).toBe("database");
    expect(storeType(["Node.js", "PostgreSQL"])).toBeUndefined();
    expect(storeType([])).toBeUndefined();
  });

  it("knows the products of the list by their names, and the ones the project added", () => {
    for (const s of KNOWN_SERVICES) expect([s.system, storeType([s.system])]).toEqual([s.system, STORE_TYPES.has(s.archType ?? "") ? s.archType : undefined]);
    const own: KnownService = { system: "ShopDB", category: "database", archType: "database", match: {} };
    expect([storeType(["ShopDB 2"]), storeType(["ShopDB 2"], [own])]).toEqual([undefined, "database"]);
  });

  it("a container whose typed technology is one counts as one: at C2 it comes after the parts, and at C3 its reader is asked", () => {
    const shop = system("shop");
    const inside = (technologies: string[], archType = "") =>
      new Interview([files("api/a.ts"), folders("api/orders", "api/billing")], { model: modelOf(shop, container("api", ["api"]), container("db", [], { technologies, archType })) });
    const readers = "c3:ask:api:data";
    expect(inside(["PostgreSQL 16"]).ids("c3:api")).toContain(readers);
    expect(
      inside(["PostgreSQL 16"])
        .section("c3:api")
        .lists.stores?.map((x) => x.id),
    ).toEqual(["el:db"]);
    expect(inside(["Go"]).ids("c3:api")).not.toContain(readers);
    // What a person set on main is what it is.
    expect(inside(["PostgreSQL"], "service").ids("c3:api")).not.toContain(readers);
    expect(inside(["Go"], "database").ids("c3:api")).toContain(readers);
  });

  it("a part a person typed the technology of is one in the lists of C2 too", () => {
    const i = c2([files("api/a.ts"), dockerfile("api", "api/Dockerfile"), workload("ledger", K8S), workload("zeta", K8S)]);
    const order = () => i.section("c2").lists.containers!.map((o) => o.label);
    expect(order()).toEqual(["api", "ledger", "zeta"]);
    i.say("c2:ledger", "yes", { technology: "PostgreSQL" });
    expect(order()).toEqual(["api", "zeta", "ledger"]);
  });
});

describe("what a card says of what dp saw", () => {
  const shop = modelOf(system("shop"), container("api", ["api"]));

  it("an import is quoted by its own text, else by the name of the file it leads to", () => {
    const i = new Interview(
      [
        files("api/a.ts"),
        folders("api/orders", "api/billing"),
        { imports: [["api/orders", "api/billing", 1]], importExamples: [["api/orders", "api/billing", "api/orders/a.ts", 1, "../billing/pay.js"]] },
      ],
      {
        model: shop,
      },
    );
    const line = (x: Interview) => x.plan().proposals.get("c3:line:api/orders>api/billing")!.evidence;
    expect(line(i)).toContainEqual(expect.objectContaining({ kind: "file", path: "api/orders/a.ts", text: "../billing/pay.js" }));
    const old = new Interview([files("api/a.ts"), folders("api/orders", "api/billing"), imports("api/orders", "api/billing", 1)], { model: shop });
    expect(line(old)).toContainEqual(expect.objectContaining({ kind: "file", path: "api/orders/a.ts", text: "billing" }));
  });

  it("says how many imports there are, one or more", () => {
    const text = (n: number) =>
      saw(new Interview([files("api/a.ts"), folders("api/orders", "api/billing"), imports("api/orders", "api/billing", n)], { model: shop }), "c3:line:api/orders>api/billing");
    expect(text(1)).toEqual(["1 import of Billing in Orders"]);
    expect(text(3)).toEqual(["3 imports of Billing in Orders, the first here"]);
  });

  it("a folder tells of the files right in it, and of those deeper", () => {
    const i = new Interview([files("api/a.ts"), folders("api/orders"), files("api/orders/api/http.ts")], { model: shop });
    expect(i.card("c3:api/orders").why).toBe("The folder api/orders has 2 source files, and 1 more in a folder inside it (api). dp takes each such folder for a part.");
    const two = new Interview([files("api/a.ts"), folders("api/orders"), files("api/orders/api/http.ts", "api/orders/db/store.ts", "api/orders/db/sql/run.ts")], { model: shop });
    expect(two.card("c3:api/orders").why).toContain("and 3 more in folders inside it (api, db and db/sql)");
    // A folder that is a component of its own has its own card.
    const own = new Interview([files("api/a.ts"), folders("api/orders", "api/orders/db")], { model: shop });
    expect(own.card("c3:api/orders").why).not.toContain("more in");
  });

  it("a second trace of a part says where it was found, not that nothing starts it", () => {
    const i = c2([files("booking/main.go"), dockerfile("booking", "booking/Dockerfile"), startedPackage("booking-service", "booking/package.json")]);
    expect(i.card("c2:booking-service").why).toBe("dp found booking-service in booking/package.json.");
  });

  it("a route that is no address people call can be refused as such", () => {
    const labels = new Interview([files("a.ts"), webhook("/webhooks/ship", "a.ts", 3)]).card("c1:webhook:/webhooks/ship").choices.map((c) => c.label);
    expect(labels).toContain("Nobody: it is not used, or it is no address");
  });

  it("the questions on what the code does not show say what dp reads", () => {
    const i = c2([files("a.ts"), service("a", 3, { folder: "a" }), service("b", 5, { folder: "b" })]);
    expect(i.card("c1:ask:outside").why).toMatch(/^dp reads packages, and the addresses in settings and compose files, not the ones inside the code\./);
    expect(i.card("c2:ask:calls").why).toMatch(/^dp reads packages, and the addresses in settings and compose files, not the ones in Kubernetes files or inside the code\./);
  });
});

describe("the name of the system", () => {
  const ask = (projectName?: string, name = "") =>
    new Interview([files("a.ts"), described("package.json", "@acme/tea-monorepo", "Sells tea.")], {
      intake: (x) => void (x.system.name = name),
      inputs: { rootName: "tea-code", ...(projectName === undefined ? {} : { projectName }) },
    }).card("about:name");

  it("is the one a person gave the project, with that of the package offered", () => {
    const f = field(ask("Tea shop"), "name")!;
    expect(f).toMatchObject({ value: "Tea shop", offers: [{ text: "@acme/tea-monorepo", path: "package.json" }] });
    expect(valueIn(ask(), "name")).toBe("@acme/tea-monorepo");
    expect(field(ask(), "name")).not.toHaveProperty("offers");
    expect(valueIn(ask("Tea shop", "Teas"), "name")).toBe("Teas");
  });
});

describe("the purpose from step 1", () => {
  const model = (description: string) => modelOf(system("shop", { description }), outside("bank"), component("x", "api"), container("api", ["api"]));
  it("is not asked again for a system on main that has no description yet: a build writes it", () => {
    const i = new Interview([files("api/a.ts"), uses("Stripe", "package.json")], { model: model("") });
    expect(i.ids("c1")).toContain("el:shop~about");
    i.intake.system.purpose = "Sells tea.";
    // Typed in the intake long ago, it is no answer of the interview.
    expect(i.ids("c1")).toContain("el:shop~about");
    i.say("about:purpose", "set");
    expect(i.ids("c1")).not.toContain("el:shop~about");
    // An answer that is there stays on the page.
    i.take("about:purpose").say("el:shop~about", "set", { description: "Sells tea and cups." }).say("about:purpose", "set");
    expect(i.card("el:shop~about").state).toBe("answered");
  });
});
