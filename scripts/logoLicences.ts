/**
 * What stands on the licences page about the logos of technologies (MOD-23, ui/public/assets/logos.json): whose they are, how an owner has one
 * taken out, the licences that some logos have of their own, and the three collections that the drawings come from. `scripts/licences.ts` puts it
 * into the text. A logo that is no more in the table (src/shared/logoTable.ts) is not named here either.
 *
 * To name a logo that asks for it: a row in OWN, or its copyright line in MIT.
 */

import { LOGO_ROWS, type LogoRow } from "../src/shared/logoTable.js";
import { REPOSITORY } from "../src/shared/repository.js";
import type { LicenceEntry } from "../ui/src/common/licencesText.js";

const CC = "https://creativecommons.org/licenses";

/**
 * Logos whose owner gives them away under a licence that asks for a name: of whom, the licence, and where the owner says so. Read on 2026-12-30. For
 * Let's Encrypt, OpenTelemetry and Sidekiq the licence is what the data of Simple Icons says: the owner's page did not say it, or was gone.
 */
const OWN: readonly (readonly [logo: string, by: string, licence: string, source: string])[] = [
  [
    "Android",
    "Google. The Android robot is reproduced or modified from work created and shared by Google and used according to terms described in the Creative Commons 3.0 Attribution License",
    "by/3.0",
    "https://developer.android.com/distribute/marketing-tools/brand-guidelines",
  ],
  ["Angular", "the Angular team at Google", "by/4.0", "https://angular.dev/press-kit"],
  ["Debian", "Copyright (c) 1999 Software in the Public Interest, Inc.", "by-sa/3.0", "https://www.debian.org/logos/"],
  ["Git", "Jason Long", "by/3.0", "https://git-scm.com/community/logos"],
  ["Jenkins", "the Jenkins project, https://jenkins.io/", "by-sa/3.0", "https://www.jenkins.io/artwork/"],
  ["Let's Encrypt", "the Internet Security Research Group", "by-nc/4.0", "https://letsencrypt.org/trademarks/"],
  ["OpenTelemetry", "the OpenTelemetry Authors", "by/4.0", "https://github.com/cncf/artwork"],
  ["PHP", "Colin Viebrock", "by-sa/4.0", "https://www.php.net/download-logos.php"],
  ["R", "Copyright (c) 2016 The R Foundation", "by-sa/4.0", "https://www.r-project.org/logo/"],
  ["Ruby", "Copyright (c) 2006 Yukihiro Matsumoto", "by-sa/2.5", "https://www.ruby-lang.org/en/about/logo/"],
  ["Rust", "the Rust Foundation", "by/4.0", "https://github.com/rust-lang/rust-artwork"],
  ["Sass", "the Sass team", "by-nc-sa/3.0", "https://sass-lang.com/styleguide/brand"],
  ["Sidekiq", "Contributed Systems", "by-sa/4.0", "https://sidekiq.org"],
  ["Solidity", "the Solidity team", "by/4.0", "https://docs.soliditylang.org/en/latest/brand-guide.html"],
  ["Vue.js", "Evan You", "by-nc-sa/4.0", "https://github.com/vuejs/art"],
  ["Yarn", "the Yarn contributors", "by/4.0", "https://github.com/yarnpkg/assets"],
  ["Zig", "the Zig Software Foundation", "by-sa/4.0", "https://github.com/ziglang/logo"],
];

/** Logos that their owners give away under the MIT licence, which asks for this line and its text. */
const MIT: readonly (readonly [logo: string, copyright: string, source: string])[] = [
  ["Bootstrap", "Copyright (c) 2011-2026 The Bootstrap Authors", "https://github.com/twbs/bootstrap"],
  ["Deno", "Copyright 2018-2026 the Deno authors", "https://github.com/denoland/docs"],
  ["GitHub Copilot", "Copyright (c) 2026 GitHub Inc.", "https://github.com/primer/octicons"],
  ["JavaScript", "Copyright (c) 2011 Christopher Williams <chris@iterativedesigns.com>", "https://github.com/voodootikigod/logo.js"],
  ["TypeORM", "Copyright (c) 2015-2025 TypeORM. http://typeorm.github.io", "https://github.com/typeorm/typeorm"],
];

/** Under the Apache License 2.0 (by the data of Simple Icons), beside every logo of a project of the Apache Software Foundation. */
const APACHE: readonly string[] = ["Fluentd", "Salt Project"];

/** Sentences that an owner asks for in so many words where the logo is shown. */
const SAID: readonly (readonly [logo: string, sentence: string])[] = [
  ["Kotlin", "Kotlin and the Kotlin logo are trademarks of the Kotlin Foundation. dp is not associated with the Kotlin Foundation."],
  ["Python", '"Python" and the Python Logo are trademarks of the Python Software Foundation (PSF). dp is not affiliated with the PSF.'],
  ["Redis", "Redis is a registered trademark of Redis Ltd. Any rights therein are reserved to Redis Ltd."],
];

const MIT_TEXT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;

/** The logos that are named in the lists above. A name that is none in the table is a row that was forgotten here, or a slip. */
export const NAMED_LOGOS: readonly string[] = [...OWN.map(([l]) => l), ...MIT.map(([l]) => l), ...APACHE, ...SAID.map(([l]) => l)];

/** The entries, for the drawings in these versions of the collections (package.json). */
export function logoEntries(versions: Readonly<Record<string, string>>, rows: readonly LogoRow[] = LOGO_ROWS): LicenceEntry[] {
  const there = new Set(rows.map(([name]) => name));
  const has = ([logo]: readonly [string, ...string[]]): boolean => there.has(logo);
  const from = (set: string): number => rows.filter(([, drawing]) => drawing.startsWith(`${set}:`)).length;
  const foundation = [...there].filter((n) => n.startsWith("Apache "));
  const version = (name: string): string => {
    if (!versions[name]) throw new Error(`package.json has no ${name}: say in scripts/logoLicences.ts where the logos come from.`);
    return versions[name]!;
  };
  const drawn = (set: string, name: string) => `${from(set)} of the logos that dp shows are drawn as in this collection, version ${version(name)}.`;
  const cc0 = "Its makers gave their drawings to everybody (CC0 1.0 Universal, https://creativecommons.org/publicdomain/zero/1.0/). The logos themselves still belong to their owners.";
  return [
    {
      names: ["The logos of technologies"],
      licence: "Of their owners",
      source: `${REPOSITORY}/issues`,
      text: [
        "All product names, logos and brands belong to their owners. dp shows them only to name the technologies a diagram uses. This does not mean that their owners support dp.",
        `Is one of them yours, and you want it changed or taken out of dp? Open an issue at ${REPOSITORY}/issues and say which one.`,
        "Each logo has the shape and the colours that its owner gave it, as the collections named below have it: some are in one colour there. One that is black is drawn in white on a dark ground, and one that is white in black on a light ground; one that could not be seen there in another way stands on a tile.",
        ...SAID.filter(has).map(([, sentence]) => sentence),
        `These logos come under a licence that asks to name its owner. They were made into smaller files, and otherwise are as they were:\n${OWN.filter(has)
          .map(([logo, by, licence, source]) => `- ${logo}: ${by.replace(/\.$/, "")}. CC ${licence.replace("/", " ").toUpperCase()}, ${CC}/${licence}/. From ${source}`)
          .join("\n")}`,
        `These come under the Apache License 2.0, whose text comes with dp in the file demo/LICENSE-APACHE-2.0 and is at https://www.apache.org/licenses/LICENSE-2.0: ${[...foundation, ...APACHE.filter((n) => there.has(n))].join(", ")}. The names of the projects of the Apache Software Foundation and their logos are its trademarks.`,
        `And these under the MIT licence:\n${MIT.filter(has)
          .map(([logo, copyright, source]) => `- ${logo}: ${copyright}, from ${source}`)
          .join("\n")}`,
        MIT_TEXT,
      ].join("\n\n"),
    },
    { names: ["SVG Logos (drawings of logos)"], licence: "CC0-1.0", source: "https://github.com/gilbarbara/logos", text: `${drawn("logos", "@iconify-json/logos")} ${cc0}` },
    { names: ["Simple Icons (drawings of logos)"], licence: "CC0-1.0", source: "https://github.com/simple-icons/simple-icons", text: `${drawn("simple", "simple-icons")} ${cc0}` },
    {
      names: ["Devicon (drawings of logos)"],
      licence: "MIT",
      source: "https://github.com/devicons/devicon",
      text: `${drawn("devicon", "@iconify-json/devicon")}\n\nThe MIT License (MIT)\n\nCopyright (c) 2015 konpa\n\n${MIT_TEXT}`,
    },
  ];
}
