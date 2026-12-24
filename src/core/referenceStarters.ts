/**
 * The starter set for Reference notes (opt-in: "Add starter entries").
 *
 * Every entry is written in our own words. Each cites its source as a book and
 * page reference only; nothing is quoted. Entries are de-duplicated by slug when
 * added (an existing entry with the same slug is kept), and the owner curates
 * them afterwards: edit, remove or add. Sorted by slug.
 *
 * "signs" is a list of things that can be checked in a C4 model (boxes, lines,
 * names, technologies) or in code. Later rule checks and BMO reviews read it.
 */
import type { ReferenceEntryInput } from "../shared/types.js";

const FSA = "Fundamentals of Software Architecture (2nd ed.), Richards and Ford";

export const REFERENCE_STARTERS: readonly ReferenceEntryInput[] = [
  {
    slug: "accidental-soa",
    title: "Accidental SOA",
    kind: "anti-pattern",
    tags: ["integration", "coupling"],
    characteristics: ["maintainability", "agility"],
    rules: ["structure/god-component"],
    sources: [`${FSA}, pp. 323-324`],
    check: true,
    summary:
      "An integration bus brought in to link a handful of systems keeps picking up duties until it runs the workflows of the whole system. Nobody chose that; it happened one feature at a time.",
    signs:
      "- One container (a bus, hub or gateway) has a line to or from almost every other container.\n- Business rules (pricing, validation, routing by customer) live inside that container, not in the services.\n- Removing the bus container would disconnect most of the diagram.\n- New features are added as new flows in the bus, not as new services.",
    whyHeading: "Why it hurts",
    why: "The bus becomes the one place every team must change. Releases queue up behind it, and an outage there stops everything.",
    instead:
      "- Keep the bus for integration only: translate formats and move messages.\n- Put business rules in the services that own the domain.\n- Limit the bus to the systems that really need it, such as legacy or on-premises ones.",
    example: "A shop adds a message bus to connect its old stock system. Over two years it also calculates discounts and checks addresses. Now each change to a discount needs the bus team.",
    notes: "",
  },
  {
    slug: "architecture-sinkhole",
    title: "Architecture Sinkhole",
    kind: "anti-pattern",
    tags: ["layering"],
    characteristics: ["simplicity", "performance"],
    rules: [],
    sources: [`${FSA}, pp. 158-159`],
    check: true,
    summary: "Most requests pass through every layer and no layer does any work on them. The layers add cost and no value.",
    signs:
      "- A layered system where components in the middle layer only call the next layer with the same arguments.\n- Component descriptions such as 'passes the request to' or 'forwards to' in the business or service layer.\n- Method bodies that are one line and call the layer below.\n- Most relationships form a straight chain: UI, service, repository, database, with no logic between.",
    whyHeading: "Why it hurts",
    why: "Each layer adds code to write, test and deploy, and adds a hop to every request. A few such requests are normal. When most are, the layering is not helping.",
    instead: "- Count a sample of requests. If most are pass-through, pick a simpler style.\n- Or let simple reads skip some layers, and record each layer that may be skipped with the reason.",
    example: "A reporting screen calls ReportService, which calls ReportRepository, which runs one query. Eight of ten screens look the same. A single module with a query function would do.",
    notes: "",
  },
  {
    slug: "big-ball-of-mud",
    title: "Big Ball of Mud",
    kind: "anti-pattern",
    tags: ["structure", "governance"],
    characteristics: ["maintainability", "modularity"],
    rules: ["structure/cycle", "structure/god-component"],
    sources: [`${FSA}, pp. 133-134`],
    check: true,
    summary: "A system with no clear structure. Any part may call any other part, and nobody can say where a given function lives.",
    signs:
      "- A component or container diagram where almost every box has lines to almost every other box.\n- Cycles: A calls B, B calls C, C calls A.\n- Components with no description, or with names like Utils, Common or Helpers that many others call.\n- No grouping of components by domain or by layer.",
    whyHeading: "Why it hurts",
    why: "An edit shows its effects far from where it was made, so each change needs wide testing and delivery slows down.",
    instead:
      "- Choose a top-level split (by domain or by layer) and put each component in exactly one group.\n- Add a rule that blocks new lines across group borders, and fix existing ones step by step.\n- Break cycles first.",
    example: "An order system has 40 components. Invoicing calls Shipping, Shipping calls Customer, and Customer calls Invoicing. A change to a tax field touches all three.",
    notes: "",
  },
  {
    slug: "broker-per-domain",
    title: "Broker per domain",
    kind: "pattern",
    tags: ["messaging", "integration"],
    characteristics: ["scalability", "fault tolerance"],
    rules: [],
    sources: [`${FSA}, pp. 380-384`],
    check: false,
    summary: "Message brokers are split along domain lines: the services of one domain use one broker, and other domains have theirs, instead of one broker for everything.",
    signs:
      "- Several broker or queue containers, each linked only to services of one domain.\n- Services that publish to a broker owned by their own domain.\n- Few or no lines from a service to a broker of another domain.",
    whyHeading: "Why it helps",
    why: "A broker problem stays inside one domain. Each broker can be sized for its own traffic, and the infrastructure follows the same lines as the services.",
    instead:
      "Use it when domains have different load or availability needs. Costs: a service must know which broker carries each topic it wants, and every extra broker is one more thing to host, watch and pay for. A single broker is simpler and is enough for small systems.",
    example: "Orders and Warehouse each have a broker. A traffic spike on orders does not slow the warehouse. The cost is two brokers to monitor.",
    notes: "",
  },
  {
    slug: "choreography-vs-orchestration",
    title: "Choreography or orchestration",
    kind: "pattern",
    tags: ["communication", "workflow"],
    characteristics: ["scalability", "recoverability"],
    rules: ["runtime/event-loop"],
    sources: [`${FSA}, pp. 375-378`],
    check: false,
    summary: "Services in a workflow either react to each other's events (choreography) or follow a central coordinator (orchestration). Each has its own costs.",
    signs:
      "- Orchestration: one component calls several services in a fixed order and holds the workflow state.\n- Choreography: services publish and subscribe to events and no component knows the whole flow.\n- A flow diagram whose steps all start from one box, or one that passes through a broker.",
    whyHeading: "Why it helps",
    why: "Orchestration gives one place for error handling, state and recovery, but the coordinator limits speed and is a single point of failure. Choreography scales and tolerates faults better, but the flow, state and errors are spread out and harder to follow.",
    instead: "Use orchestration for complex flows with many error paths. Use choreography for simple flows that need speed and loose coupling. Record the choice in a decision.",
    example: "Placing an order has payment, stock and email. Payment and stock may fail and need a rollback, so a coordinator handles them. Sending the email just reacts to an 'order placed' event.",
    notes: "",
  },
  {
    slug: "cqrs",
    title: "CQRS",
    kind: "pattern",
    tags: ["data", "communication"],
    characteristics: ["scalability", "performance"],
    rules: [],
    sources: [`${FSA}, pp. 378-379`],
    check: false,
    summary:
      "Changes (commands) and lookups (queries) are handled by separate models, often with separate data stores, the read store updated from the write side, usually asynchronously. Each side can then be shaped for its job.",
    signs:
      "- Two data stores for the same domain, one written by command components and one read by query components.\n- A line from the write side to the read side, usually asynchronous.\n- Separate read and write components or containers for the same data.",
    whyHeading: "Why it helps",
    why: "Reads and writes often differ in load, security and data shape. Splitting them lets each scale and be protected on its own. The price is eventual consistency and more parts to run.",
    instead:
      "Use it when reads far outnumber writes or the two need different models. Skip it for simple create-read-update-delete screens. Say in the model how the read side is updated and how stale it may be.",
    example: "A catalogue is updated a few times a day but read thousands of times a second. Edits go to a relational store. A search index, filled from change events, serves the reads.",
    notes: "",
  },
  {
    slug: "distributed-monolith",
    title: "Distributed Monolith",
    kind: "anti-pattern",
    tags: ["coupling", "deployment"],
    characteristics: ["deployability", "agility", "fault tolerance"],
    rules: ["data/shared-database", "data/several-writers", "runtime/long-chain"],
    sources: [`${FSA}, p. 38 (named in passing)`],
    check: true,
    summary: "A system split into many services that still cannot change or deploy alone. It has the costs of a network and the coupling of one program.",
    signs:
      "- Services call each other synchronously in long chains (A calls B calls C calls D).\n- Two or more services write the same database.\n- Services share a library with domain types, so a change forces all of them to redeploy.\n- Services are always released together, or the relationship descriptions say 'must be deployed with'.",
    whyHeading: "Why it hurts",
    why: "One failure or slow call spreads along the chain. Each release needs coordination, so the benefits of separate services are lost.",
    instead:
      "- Give each service its own data and a stable contract.\n- Replace long call chains with events or merge services that always change together.\n- Keep domain types out of shared libraries.",
    example: "Checkout, Pricing and Stock are three services on one schema. A new price column needs all three to ship on the same day.",
    notes: "",
  },
  {
    slug: "entity-trap",
    title: "Entity Trap",
    kind: "anti-pattern",
    tags: ["components", "modularity"],
    characteristics: ["maintainability", "modularity"],
    rules: ["structure/entity-trap"],
    sources: [`${FSA}, pp. 115-116 (Ch. 8, Component-Based Thinking)`],
    check: true,
    summary: "Components are cut around the main data records (one per table or noun) instead of around what the system does. Each one collects every feature that touches its record.",
    signs:
      "- Component names that are a data noun plus a vague suffix, such as PatientManager or AccountHandler.\n- A component whose only operations are create, read, update and delete for one table.\n- Descriptions that name only the data ('patient records') and no business action.\n- The same few entity components called by almost every other component.",
    whyHeading: "Why it hurts",
    why: "Entity components grow without limit, because every feature touches an entity. Names say little about behaviour, so people cannot tell where a rule belongs.",
    instead:
      "- Name components by the job they do: Appointment Booking, Refund Approval, Reminder Sending.\n- Write a one-sentence responsibility for each. If it needs 'and', split it.\n- If the system truly is just forms over tables, a code generator or low-code tool may fit better than hand-built components.",
    example:
      "PatientManager books visits, sends reminders, bills insurers and stores lab results. Splitting it into Visit Booking, Reminder Sending and Insurance Billing gives each part one clear job and owner.",
    notes: "",
  },
  {
    slug: "frozen-caveman",
    title: "Frozen Caveman",
    kind: "anti-pattern",
    tags: ["decisions", "people"],
    characteristics: ["agility"],
    rules: [],
    sources: [`${FSA}, p. 24`],
    check: false,
    summary: "An architect keeps designing around a risk from a past failure, even when it no longer applies to the new system.",
    signs:
      "- The same concern appears in every decision record, such as 'must be on premises' or 'must have a second database', with no new evidence.\n- A technology or constraint is rejected with a reason that points to an old incident.\n- Repeated requirements that the current business drivers do not explain.",
    whyHeading: "Why it hurts",
    why: "The design carries cost and complexity for a risk that may be small or gone. Better options are ruled out without a fair look.",
    instead: "- For each recurring constraint, ask what the real risk is today and how likely it is.\n- Write the reason in the decision record with a date, and review it when the context changes.",
    example: "After one data loss in 2015, every new design must have three copies of every table. The new reporting tool holds only a disposable cache and does not need them.",
    notes: "",
  },
  {
    slug: "grains-of-sand",
    title: "Grains of Sand",
    kind: "anti-pattern",
    tags: ["services", "granularity"],
    characteristics: ["maintainability", "performance"],
    rules: ["structure/too-many-services", "runtime/chatty-pair", "runtime/long-chain"],
    sources: [`${FSA}, pp. 351-352`],
    check: true,
    summary: "Services are cut too small. Each does very little and needs many calls to other services to get anything done.",
    signs:
      "- Many tiny containers with one or two operations each.\n- A request that needs more than four or five service calls to finish.\n- Pairs of services where one is only ever called by the other, or that always change together.\n- Per-service overhead (pipeline, database, on-call) larger than the code it runs.",
    whyHeading: "Why it hurts",
    why: "Network calls add delay and failure points. Teams spend time on wiring and deployments and little on features.",
    instead: "- Merge services that change together or call each other on every request.\n- Cut services along domain boundaries, not by function or table.",
    example: "Address Validation, Address Formatting and Address Storage are three services. Every address change touches all three, so they become one Address service.",
    notes: "",
  },
  {
    slug: "ivory-tower-architect",
    title: "Ivory Tower Architect",
    kind: "anti-pattern",
    tags: ["people", "governance"],
    characteristics: ["agility", "maintainability"],
    rules: [],
    sources: [`${FSA}, pp. 76, 457`],
    check: false,
    summary: "An architect hands down decisions without talking to the people who build and run the system.",
    signs:
      "- Decision records with no named developer, operator or product owner as a participant.\n- Decisions that name a product or technology but no driving characteristic or trade-off.\n- Comments or questions from the team on the model that were never answered.\n- A model whose code paths or technologies do not match the code.",
    whyHeading: "Why it hurts",
    why: "Decisions miss practical limits, teams work around them, and the model drifts from the real system.",
    instead: "- Discuss structural decisions with the people who will build them and record the trade-offs.\n- Answer comments and check the model against the code.",
    example: "A design requires a graph database. The team has never run one, and the on-call group was not asked. It is replaced three months later.",
    notes: "",
  },
  {
    slug: "microkernel-plug-ins",
    title: "Microkernel with plug-ins",
    kind: "pattern",
    tags: ["structure", "extensibility"],
    characteristics: ["extensibility", "adaptability", "simplicity"],
    rules: [],
    sources: [`${FSA}, pp. 193-195, 203-204`],
    check: false,
    summary: "A small core holds the basic features. Variable or custom behaviour lives in separate plug-ins that the core finds and calls.",
    signs:
      "- One core container or component with several plug-in components, each with a line from the core and no line to other plug-ins.\n- A registry or loader in the core that looks plug-ins up by name or type.\n- Plug-in names that describe a variant, such as a country, device or customer type.\n- Few or no if/else chains in the core on those variants.",
    whyHeading: "Why it helps",
    why: "Custom rules stay out of the core, so the core stays simple and stable and new variants are added without changing it. Costs: the core is one deployment unit and scales as one, and plug-ins that depend on each other undo the benefit.",
    instead:
      "Use it for products that need per-customer or per-region behaviour. Keep plug-ins independent and give them one entry point. Do not use it when every part needs to scale or deploy on its own.",
    example: "A survey tool has a core that collects answers. Each export format (spreadsheet, slide pack, printed summary) is a plug-in. Supporting a new format means adding one plug-in.",
    notes: "",
  },
  {
    slug: "shared-entity-library",
    title: "Shared entity library",
    kind: "anti-pattern",
    tags: ["data", "coupling"],
    characteristics: ["deployability", "maintainability"],
    rules: ["data/shared-database"],
    sources: [`${FSA}, pp. 216-218`],
    check: true,
    summary:
      "Services on one database all link the same package of classes for every table. Since each service carries that whole package, altering one table means rebuilding and releasing all of them, even those that never use it.",
    signs:
      "- Two or more containers have lines to the same database container, especially when both write to it (a shared database alone can be fine; the single package is the problem).\n- A library or component named Entities, Models, Domain or Common used by many containers.\n- Relationship or component descriptions mention a 'shared schema'.",
    whyHeading: "Why it hurts",
    why: "Services cannot be released alone, and any schema change has a wide blast radius. Services in effect form one unit that happens to run in several places.",
    instead:
      "- Group the tables by business area and give each group its own entity package, so a change reaches only the services that use that group.\n- Let one owner write each group and share data through that owner's interface or events.\n- Put the few tables every service needs in one small package that a single team changes.",
    example: "Seven services use one entities package for forty tables. Renaming a column in Shipment means seven releases. After grouping by business area, it means one.",
    notes: "",
  },
  {
    slug: "sidecar-and-service-mesh",
    title: "Sidecar and service mesh",
    kind: "pattern",
    tags: ["operations", "reuse"],
    characteristics: ["observability", "security", "maintainability"],
    rules: [],
    sources: [`${FSA}, pp. 334-336, 372-375`],
    check: false,
    summary:
      "Code for technical concerns every service needs (tracing, metrics, token checks, retry rules) is packaged as a helper that runs beside each service, and a central control layer configures all the helpers as one mesh.",
    signs:
      "- A small container or component deployed beside each service and described as handling logging, security or routing.\n- A control-plane container with lines to every sidecar.\n- Services that call each other through their sidecars, not directly.",
    whyHeading: "Why it helps",
    why: "It keeps operational concerns the same everywhere without coupling domain code. Teams can own their service and still follow common rules. Costs: the helper must be rebuilt for each language or runtime in use, it tends to gain features until it is hard to change, and teams that adapt it on their own end up with different versions.",
    instead: "Use it for operational concerns only. Keep domain logic and domain types duplicated, not shared. Document what the sidecar must do so teams cannot add domain logic to it.",
    example: "Every service has a sidecar that adds a trace id and checks tokens. Changing the token check is a mesh update, not forty releases.",
    notes: "",
  },
  {
    slug: "swarm-of-gnats",
    title: "Swarm of Gnats",
    kind: "anti-pattern",
    tags: ["events", "granularity"],
    characteristics: ["maintainability", "performance"],
    rules: ["runtime/unread-topic"],
    sources: [`${FSA}, pp. 246-249`],
    check: true,
    summary: "An event-driven system publishes a very large number of tiny events, one for each small step or field change.",
    signs:
      "- Many topics or event types for one business action, such as one per changed field.\n- Consumers that subscribe to five or more event types to follow one flow.\n- Event names that describe a field or a technical step, not a business outcome.\n- Relationship descriptions that list a long chain of derived events.",
    whyHeading: "Why it hurts",
    why: "Consumers must collect many events to understand one change, the broker carries far more traffic than the business does, and the flow is hard to follow. The reverse mistake, one catch-all event, makes each consumer read the body just to learn whether it cares.",
    instead:
      "- Shape events around what happened in business terms (a delivery arrived, a refund was approved), not around internal steps.\n- When one action changes several values, send them together in one event that says what changed.",
    example: "Receiving a delivery publishes PalletScanned, BinAssigned and StockAdjusted for every pallet. One DeliveryReceived event listing the pallets and their bins replaces them.",
    notes: "",
  },
];
