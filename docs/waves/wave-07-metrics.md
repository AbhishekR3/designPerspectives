# Wave 07: Model metrics

|                 |                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**      | Metrics are computed from the model's relationships, not from code. A Metrics page explains every figure, and a brownfield view shows the same kind of numbers from the code scan's facts. Ready to run                                                                                                                                                                              |
| **Branch**      | `feat/w07-metrics`, from `main`                                                                                                                                                                                                                                                                                                                                                      |
| **Size**        | M                                                                                                                                                                                                                                                                                                                                                                                    |
| **Release**     | 0.11.0 (with Waves 6, 8, 31)                                                                                                                                                                                                                                                                                                                                                         |
| **Depends on**  | Nothing. It reads the model only. It reuses two things built earlier: the CSV writer `src/shared/csv.ts` from [Wave 4](wave-04-roles-data-variants.md) (no second writer) and the generated large model of [Wave 28](wave-28-quality-for-1-0.md) part 28a (no second generator). The brownfield view reads the code scan's `evidence.json`, so it also needs the Wave 5 reader's facts |
| **Owner items** | 6 ([README.md](README.md#where-each-item-went))                                                                                                                                                                                                                                                                                                                                      |

Read [README.md](README.md) first: its rules, agents and checks apply to this wave.

## Goal

Show coupling numbers for every system, container and component: who depends on it, what it depends on, how unstable it is, and which cycles it sits in. The numbers come from the lines drawn in the model, so they work for any codebase and any language, and they change when a draft changes the model. Each number says what it can and cannot see. A **Metrics page** lists every figure dp or BMO gives, how it is calculated and what is not computed. A **brownfield view** shows coupling and size figures from a code scan before the model is complete.

## Owner request covered

> - Consider metrics such as LCOM, Instability, etc

**What is not built, and why.** LCOM, complexity, abstractness and distance from the main sequence need function bodies, field use and type kinds. Wave 5's table reader finds imports and definition names well enough to call them approximate, but it reads bodies and fields badly, so these would be wrong too often to show as numbers. LCOM comes only with a parser dependency, which is not in 1.0.0. Importing a report from a tool that already measures them is a planned feature (after 1.0.0). The Metrics page says all this in plain words.

## What exists today [Fact]

- No metric is computed anywhere.
- **The model graph:** elements with a parent, relationships between them, and diagrams that lift a lower-level relationship to a higher level as a derived edge (`src/core/diagrams.ts`, documented at its top).
- **Where numbers can show:** overlays (`ui/src/colourOverlays.ts:8-14`, `:128-196`); the badge row on boxes (`ui/src/canvas/BoxesAndLines.tsx:461-503`); `ElementSummary` (`src/shared/types.ts:264-300`).
- **What the book says** (notes `fundamentals-of-software-architecture-richards-ford.md`): instability I = Ce ÷ (Ca + Ce) (`:51`); the ideas for dp are at `:55-56`.
- A relationship through a broker is two relationships, source → broker → target (COD-08 `via`).

## Design

1. **`src/core/metrics.ts`** (new): a pure function of the model. No files, no worker, no cache: a model is hundreds of elements, and the work is linear in elements plus relationships.
2. **Per element, at its own level** (system, container, component):
   - **Ca**, afferent coupling: the number of distinct other elements at that level that depend on it.
   - **Ce**, efferent coupling: the number of distinct other elements at that level it depends on.
   - **I** = Ce ÷ (Ca + Ce), shown as "—" when both are 0.
   - **Cycle:** whether it sits in a cycle (a strongly connected component of more than one element, or a line to itself), and which one. Computed by Tarjan's algorithm at each level.
   - A line `A → B` means A depends on B.
3. **Lifting.** The ends of a relationship are lifted to the level being measured by the same rule the diagrams use, so a number matches what the diagram draws. People and external systems count as nodes at every level. The exact rule is settled in step 2 against `diagrams.ts` and tested on the demo.
4. **Coverage note.** Every number says: "from N modelled lines; a dependency that is not drawn is not counted." The class is computed, over the model as it is.
5. **Surfaces** (Q7.2).
   - A "Coupling" section in the element panel: Ca, Ce, I, and the cycle with its members as chips.
   - An overlay `@metric:instability`, `@metric:ca`, `@metric:ce` and `@metric:cycle`, in bands with a legend that shows the coverage note.
   - `dp metrics [--level system|container|component] [--json|--csv]`. The CSV goes through `src/shared/csv.ts` (Wave 4), so quoting and the formula-character rule are the same as everywhere else.
   - `GET /api/metrics`, computed per request for the version shown (main, a draft, a git ref), so a draft's numbers are available beside main's.
6. **No thresholds here.** Turning a cycle, a very high Ce or a very high Ca into a Finding is Wave 8's job (rules and presets), so the limits live in one place.
7. **A Metrics page** (`p=metrics`, a page over the diagram).
   - A table per level (system, container, component) of Ca, Ce, I and cycle, with search.
   - A "How it is calculated" panel for each figure: the formula, what is counted, the coverage note, the class, and **an example worked on an element of this model** ("Payments: Ca 3, Ce 2, I = 2 ÷ 5 = 0.40").
   - **What is not computed and why** (the list above).
   - Figures that BMO supplies (for example proposed ratings, once Wave 11 exists) are listed too and **marked as BMO's**, with their class.
   - The Wave 9 hint chips link to the panel for their figure.
8. **Brownfield view** (from scan facts). On the Metrics page, a tab "From the code scan" shows, per container candidate in `architecture/import/evidence.json`: source files, languages (files per language, Wave 5), size, and Ca, Ce and I over the scan's folder graph. It works before any model exists. Every figure says "approximate: from the scan's imports" and names the scan's date; the tab is empty with a hint when there is no scan. It never writes into the model.

## Determinism

| Output            | Class                             |
| ----------------- | --------------------------------- |
| Ca, Ce, I, cycles | computed, over the modelled lines |

## Owner answers

- **Q7.1:** compute Ca, Ce, instability and cycles from the model. LCOM, complexity, abstractness and distance are not built; LCOM only with a parser dependency (not in 1.0.0). Report import comes after 1.0.0 (planned).
- **Metrics page and brownfield view:** built here for 1.0.0 (item 7 and 8). Formulas, examples from the model, what is not computed and why, and BMO's figures marked.
- **Q7.2:** a panel section, an overlay and `dp metrics --json|--csv`, as recommended; named "Coupling" because they are no longer code metrics.
- **Q7.3:** a worker thread, a cache and a 20,000-file test are not needed. A test with a generated model of 5,000 elements and 20,000 lines under a time budget replaces them.
- **Q7.4:** thresholds move to Wave 8's rules.
- **Vision:** feature L (metrics are part of BMO's analysis; BMO reads them in its packs).

## Questions, options and answers

_The owner's words as written. Every question here is answered and applied. When the wave closes, this section is copied into the wave's review file. The questions were asked about code metrics, before the owner chose model coupling; the "Applied" lines say what changed._

### ★Q7.1 Which metrics are computed, approximate or imported?

**Analysis** [Fact]

- **No metric is computed today.**
- **The raw material exists:**
  - the file import graph (`codeMap.ts:235-249`);
  - the folder graph (`scan.ts:966-975`);
  - line counts (`codeMap.ts:251-256`);
  - rough function ranges (`codeMap.ts:484-523`).
- **What the book says** (notes `fundamentals…md:50-55`, `:102`):
  - instability I = Ce ÷ (Ca + Ce);
  - abstractness A, and distance D = |A + I − 1|;
  - LCOM measures structural cohesion, not logical cohesion;
  - complexity: the industry norm is below 10; the authors prefer below 5.

**Per metric**

- **Ca, Ce, I and cycles: computed** from imports. They are exact for what the import graph sees, with a coverage note such as "JS/TS: relative imports only".
- **A and D:** computed where a language has abstract types (Java, and TypeScript interfaces and abstract classes). Approximate for Python ABCs and Protocols.
- **Complexity: approximate.** Decision points per function, counted from tokens the way common tools count them [Training]. Tested on fixtures with known values.
- **LCOM4: approximate.** It counts groups of methods linked by the fields they share, read from tokens. Java fields used without `this.` are a known miss.
  - The alternative is importing it from a Java metrics report where a team has one.
  - Few tools report LCOM for Python or TypeScript [Training].

**Recommended.** Compute Ca, Ce, I, cycles, A and D. Compute complexity and LCOM4 as approximate, with labels. Import from reports later, if teams have them.

**Owner's thinking:** Go with what you think is best.

**Applied.** Changed by Q5.1 and Q5.2. Ca, Ce, instability and cycles are **computed from the model's own lines**, per level, so they work for any language. LCOM, complexity, abstractness and distance need a parser, so they are not built; importing a report from a tool that already measures them is a planned feature. A brownfield view gives similar figures from the scan.

### Q7.2 Where metrics show

**Recommended.**

- A "Code metrics" section in the panel.
- An overlay.
- `dp metrics --json|--csv`.

A chart of abstractness against instability (the "main sequence") comes later.

**Owner's thinking:** Go with what you think is best.

**Applied.** As recommended, renamed 'Coupling': a panel section, an overlay, `dp metrics --json|--csv` and the Metrics page.

### Q7.3 Speed on large repositories

**Recommended**

- Heavy work runs in the CLI or a worker thread, with a cache. It never runs inside a web request.
- A test on a generated repository of 20,000 files.

**Owner's thinking:** Go with what you think is best.

**Applied.** No worker thread, cache or 20,000-file test: the work is linear in the model, which is small. A test with a generated model of 5,000 elements and 20,000 lines under a written time budget replaces them.

### Q7.4 Thresholds

**Recommended.** Thresholds are sidecar settings:

- complexity warns at 10;
- D warns at 0.7 [Proposal];
- cycles are always reported.

**Owner's thinking:** Go with what you think is best.

**Applied.** Thresholds move to Wave 8's rules as rule parameters, so the limits live in one place. The complexity and distance thresholds are gone with those metrics.

## Stop and ask if

- Someone asks for complexity, cohesion or abstractness computed by dp. That needs more than the table reader gives (function bodies, field use), that is, a parser dependency.
- The lifting rule cannot be made to match what the diagrams draw.

## Steps and agents

| #   | Step                                                    | Agent · model            | Files                                                                                                                            | Done when                                                                                                                     |
| --- | ------------------------------------------------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1   | Re-anchor                                               | Explore · Haiku          | The files above                                                                                                                  | Anchors confirmed                                                                                                             |
| 2   | Algorithms: lifting rule, Ca/Ce/I, Tarjan               | general-purpose · Opus   | `src/core/metrics.ts` (new), `diagrams.ts` (read)                                                                                | Values are correct on hand-made models and match the demo's diagrams                                                          |
| 3   | Route, CLI, panel section, overlay                      | general-purpose · Sonnet | `src/server/routes/metrics.ts` (new), `src/cli.ts`, `ui/src/panels/ElementPanel.tsx`, `colourOverlays.ts`, `src/shared/types.ts` | Works by keyboard; the legend shows the coverage note                                                                         |
| 3b  | Metrics page, formulas and examples, brownfield tab     | general-purpose · Sonnet | `ui/src/pages/MetricsPage.tsx` (new), `useNavigation.ts`, `App.tsx`, `src/core/metrics.ts`, `src/import/` (read `evidence.json`) | The page works by keyboard; every figure has a formula and a worked example; the brownfield tab works with and without a scan |
| 4   | Fixture tests with known values (not the step 2 author) | general-purpose · Sonnet | `tests/unit/metrics*.test.ts`                                                                                                    | Tests as listed below                                                                                                         |
| 5   | Docs                                                    | general-purpose · Haiku  | decisions.md, the review file (notes for the release entry), README, CLAUDE.md                                                   | All docs updated                                                                                                              |
| 6   | Review                                                  | main session             | —                                                                                                                                | `/code-review` (high) findings fixed                                                                                          |

## Required in this wave

- **Routes.** `GET /api/metrics` (and the brownfield data) needs `open`; it follows the hiding rule of [Wave 19](wave-19-lenses-for-roles.md), so figures never reveal an element hidden from the person (the numbers of a visible element count only lines the person may see).
- **Hub** and **read-only mode:** unchanged behaviour; it only reads.
- **Model data.** None: metrics are not stored.
- **Static export.** Metrics are not in the default export list ([Wave 21](wave-21-static-export.md)); the model and diagrams they come from are.
- **Performance.** A test on a generated model of 5,000 elements and 20,000 lines, with the time budget written down in the review file. Use the generator of Wave 28a (`tests/unit/largeModel.ts`) when it exists; if it does not, write it there so that Wave 28a finds it.

## Tests

- **Coupling.** Hand-computed Ca, Ce and I on small models at each level; a person and an external system as nodes.
- **Lifting.** A line between components in two containers is counted at the container level the way the diagram draws it.
- **Cycles.** A two-element cycle, a three-element cycle, a line to itself, and a model with none.
- **Broker pairs.** A → broker → B counts A on the broker and the broker on B.
- **Versions.** The same model gives the same numbers twice; a draft's numbers differ from main's after an edit.
- **Browser.** The overlay and the panel section; the Metrics page shows a worked example for each figure and the list of what is not computed; BMO's figures are marked.
- **Brownfield.** On a fixture scan, the container candidates show files per language and Ca/Ce/I from the folder graph, marked approximate; with no scan the tab shows a hint.

## Docs

- **New decision entry:** metrics are computed from the model, not from code; which ones, with the coverage note; the Metrics page and the brownfield view; limits live in Wave 8. (COD-06 records the decision not to parse code.)
- **Demo.** The demo tour says where the Metrics page and one cycle are.
- **README:** metrics. **CLAUDE.md:** `metrics.ts`. **The review file** (not the CHANGELOG, which the release change writes): this wave's notes for the release entry.
- **planned_features.md:** the brownfield-metrics line is closed for coupling and cycles; abstractness, complexity and cohesion stay as a report-import planned feature.
- **`docs/determinism.md`:** rows for this wave.

## Out of scope

- Complexity, LCOM, abstractness, distance, and a main-sequence chart.
- Anything read from code.
- Trends over time. The computed "vitality" health row is [Wave 9](wave-09-characteristics-table.md)'s.
- Importing metric reports (planned feature). Test coverage figures.

## Start prompt

```
Run Wave 07 of the designPerspectives plan. Read docs/waves/README.md, then
docs/waves/wave-07-metrics.md, and follow them: branch from main as the header says, run
the steps with the agents and models in the table, brief each subagent with files and line
ranges and the words "never run git stash, never push", run the checks, update the docs,
and commit by path. Stop and ask me if a "Stop and ask if" condition is met or an answer
this wave needs is missing.
```
