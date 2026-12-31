# .nivo

A language for writing NIVO packages. A package is a set of blocks (departments, policies, records, agents, workflows), written
like configuration, with plain TypeScript wherever something is computed. The compiler turns each `.nivo` file into TypeScript
that extends the classes of the NIVO SDK, so the SDK and TypeScript check it as they check a package written by hand.

The examples below are about an invented spa.

The whole grammar is on one page: [docs/GRAMMAR.md](docs/GRAMMAR.md).

## TypeScript or .nivo, whichever you like

Both are first class. A package may be written wholly in TypeScript, wholly in `.nivo`, or in both, file by file: they use each
other's names and end as the same package. Nobody has to move a TypeScript package to `.nivo`.

The same two declarations, first in `.nivo`:

```nivo
policy ApprovesRefunds {
    title   = { vi: "Duyệt hoàn tiền", en: "Approve refunds" }
    extends = ["staff"]
}

object Visit {
    title = { vi: "Lịch hẹn", en: "Visit" }
    field guest { vi: "Khách", en: "Guest" } indexed = text(1, 120)
}
```

and in TypeScript:

```ts
import { NivoField, NivoObject, Policy } from "@starci/nivoos-sdk"
import { z } from "zod"

export class ApprovesRefunds extends Policy({
    key: "approves-refunds",
    title: { vi: "Duyệt hoàn tiền", en: "Approve refunds" },
    extends: ["staff"],
}) {}

export class Visit extends NivoObject({ key: "spa.visit", title: { vi: "Lịch hẹn", en: "Visit" } }) {
    @NivoField(z.string().min(1).max(120), { indexed: true, title: { vi: "Khách", en: "Guest" } })
    guest!: string
}
```

## A short tour

Left of `=` is NIVO, right of `=` is a TypeScript expression. The one addition is a span: `5s`, `30m`, `12h`, `2d`.
A text that people read is an object by language, and the compiler passes on whatever languages are there.

```nivo
namespace spa

policy ApprovesRefunds {
    title   = { vi: "Duyệt hoàn tiền", en: "Approve refunds" }
    extends = ["staff"]
}

object Visit {
    title = { vi: "Lịch hẹn", en: "Visit" }
    field guest { vi: "Khách", en: "Guest" } indexed = text(1, 120)
    field state { vi: "Trạng thái", en: "State" } {
        booked = { vi: "Đã đặt", en: "Booked" }
        done   = { vi: "Xong", en: "Done" }
    }
}
```

A declaration is `kind Name { member = value }`. It becomes `export class Name extends <SdkClass>({ ... }) {}`.
The same rule serves `department`, `room`, `user`, `account`, `agent`, `tab`, `workbench`, `metric`, `harness`, `journey`,
`website`, `task`, `workspace`, `event`, `document`, AI keys and the rest. A `key` that is not written is made from the name.

A workflow is a `state` and steps joined by roads. A step holds its own code, in ordinary TypeScript:

```nivo
workflow book-visit {
    version     = 1
    title       = { vi: "Đặt lịch", en: "Book a visit" }
    description = { vi: "Nhận yêu cầu đặt lịch.", en: "Takes a wish for a visit." }
    icon        = "take-order"
    subject     = Subject.each
    state {
        guest  = text(1, 120)
        people = int(1, 8)
    }

    step check {
        title = { vi: "Xem yêu cầu", en: "Look at the wish" }
        door {
            title = { vi: "Đặt lịch", en: "Book" }
            data {
                guest  = text(1, 120)
                people = int(1, 8)
            }
        }
        version = 1
        icon    = "record"
        input {
            people = state.people
        }
        output {
            large = bool()
        }
        reads    = []
        mutation = "none"

        run(input) {
            return { large: input.people > 4 }
        }

        next = ask-first
    }

    ask ask-first {
        title = { vi: "Nhận khách?", en: "Take them?" }

        choice yes = { vi: "Nhận", en: "Yes" }
        choice no  = { vi: "Không", en: "No" }

        row { vi: "Khách", en: "Guest" } = state.guest

        timeout = 12h
        next    = answered
    }

    after answered {
        title = { vi: "Trả lời", en: "Answer" }
        of    = ask-first
        yes     -> booked
        no      -> refused
        timeout -> refused
    }

    end booked  = { vi: "Đã đặt", en: "Booked" }
    end refused = { vi: "Không nhận", en: "Refused" }
}
```

The type of a step's input comes from `state`, so it is written once. A road to a step that is not there is refused, with the
names that are. Where a `run` ends is told by TypeScript's own parser, so braces inside texts, templates, patterns and comments
are safe.

Other steps: `if` (`yes ->`, `no ->`), `switch` (on a value of the state), `form` (a person fills it in), `wait` (for an event or a
record), `loop`, `call` or `parallel` (other workflows, side by side). A `door` opens a workflow by hand, and takes triggers:
`on event`, `on schedule`, `on command`, `on webhook`, `on becomes`.

`.nivo` and TypeScript files use each other: `use Name from "./file.nivo"` (or `use Name as Other`), `use` of a `.ts` file or a
package, and TypeScript files import the generated `./file.ts`. `type`, `interface`, `const` and `export` at the top of a file are
plain TypeScript. SDK words such as `secret`, `env`, `views`, `On`, `Cron` and `Subject` are imported for you.

## The program

Needs Node 22 or newer.

```sh
npm install
npm run build
node dist/src/main.js compile <file|folder> --out <folder>
node dist/src/main.js check <folder>
node dist/src/main.js fmt <file|folder> [--check]
```

- `compile` writes `x.ts` and a source map for each `x.nivo`, and copies the other files of the folder (not those that start with a
  dot). It writes nothing when any file has a fault, and never over a `.ts` file it did not make.
- `check` compiles in memory and lets TypeScript check the result, together with the folder's own `.ts` files. Every fault is told
  as `file:line:column code message`, in the `.nivo` file. It uses the folder's `tsconfig.json`, or the nearest one above.
  The packages the code imports (the NIVO SDK, `zod`) must be installed where the folder can find them.
- `fmt` indents blocks, lines up `=` and `->`, and moves embedded TypeScript without rewriting it. A file with faults is left alone.

The compiler can be used from code: `compile(text, { fileName })` gives `{ code, map, diagnostics }` and never throws.

```sh
npm test
```

## What works

- Every block of a package: the declarations, record tables, events, cells, workflows with all their steps, doors and triggers.
- `compile` with source maps, `check` with every fault at its line in the `.nivo` file, `fmt`.
- A package written wholly in `.nivo` type-checks against the SDK and is built by the SDK's own package build.

## What does not work yet

- `nivo check` does not run the rules of the package build. A package it passes may still be refused by `nivoos package build`
  (a default in a door's data, an icon that does not exist, a callee missing from `reads`, text built in a step's `input`, …).
  Those refusals name the workflow and the step class, not the line of the `.nivo` file.
- While a `.nivo` file has a fault of its own, `check` shows those faults only; types are checked when they are mended.
- Nothing is published to npm. A package needs a version of the NIVO SDK that is not on npm yet.
- Flow tests (`test Name of Workflow { run name { ... } }`) compile, but only an SDK that has `FlowTest` can check and run them.
- No language server.
- A block on one line may hold one member only.
- `#` starts a comment only on a line of its own; after a value, use `//`.
- Step names are unique within a file, so two workflows in one file cannot both have a step `done`.
- TypeScript files import `./x.ts`, not `./x.nivo`.

## Licence

No licence is chosen yet: all rights reserved.
