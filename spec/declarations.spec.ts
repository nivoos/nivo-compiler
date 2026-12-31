import assert from "node:assert/strict"
import { test } from "node:test"
import { compile } from "../src/compile.js"
import { KINDS, pascal } from "../src/names.js"
import { fixture, flat, good } from "./helpers.js"

for (const [kind, { factory, key }] of KINDS) {
    if (kind === "cell" || kind === "operation") continue
    test(`${kind} is a class of ${factory}`, () => {
        const code = flat(`namespace spa\n${kind} TheThing {\n    title = { en: "T" }\n}\n`)
        assert.ok(code.includes(`export class TheThing extends ${factory}({`), code)
        assert.ok(code.includes(`import { ${factory} } from "@starci/nivoos-sdk"`), code)
        assert.equal(code.includes("key: "), key !== undefined)
    })
}

test("a key is made from the name, with the namespace where the engine wants it", () => {
    assert.match(flat('namespace spa\nagent FrontDesk {\n    version = 1\n}\n'), /key: "spa\.front-desk"/)
    assert.match(flat("namespace spa\nworkspace SpaWorkspace {}\n"), /key: "spa\.workspace"/)
    assert.match(flat("namespace spa\npolicy ApprovesRefunds {}\n"), /key: "approves-refunds"/)
    assert.match(flat("event VisitDone {}\n"), /key: "visit-done"/)
    const written = flat('namespace spa\nagent Desk {\n    key = "own"\n}\n')
    assert.match(written, /key: "own"/)
    assert.doesNotMatch(written, /spa\.desk/)
})

test("a cell holds its schemas and its code", () => {
    const code = flat(`namespace spa
cell send-line {
    title = { en: "Send" }
    input {
        text = text(1, 600, "hi")
        many = list(int(0, 9), 3)
    }
    output = SentShape
    run(input, reach) { return input }
}
`)
    assert.match(code, /export class SendLine extends Cell\(\{ key: "spa\.send-line"/)
    assert.match(code, /text: z\.string\(\)\.min\(1\)\.max\(600\)\.default\("hi"\)/)
    assert.match(code, /many: z\.array\(z\.number\(\)\.int\(\)\.min\(0\)\.max\(9\)\)\.max\(3\)/)
    assert.match(code, /\}\)\.run\(\(input, reach\) => \{ return input \}\) \{\}/)
})

test("the type words", () => {
    const code = flat(`type T {
    a = bool()
    b = bool(true)
    c = one_of("x", "y")
    d = money(0, 5)
    e = id(Visit)
    f = number(1)
    g = date()
    h = datetime()
    i = Other.member
    j = text(9).optional()
    k = z.string().email()
}
`)
    for (const part of [
        "a: z.boolean(),",
        "b: z.boolean().default(true),",
        'c: z.enum(["x", "y"]),',
        "d: nivoMoney().min(0).max(5),",
        "e: idOf(Visit),",
        "f: z.number().min(1),",
        "g: nivoDate(),",
        "h: nivoDateTime(),",
        "i: Other.shape.member,",
        "j: z.string().max(9).optional(),",
        "k: z.string().email(),",
        "export type T = z.infer<typeof T>",
    ]) {
        assert.ok(code.includes(part), `${part} in ${code}`)
    }
})

test("a record table marks every field", () => {
    const code = flat(`namespace spa
object Visit {
    title = { en: "Visit" }
    field guest { en: "Guest" } indexed unique = text(1, 20)
    field size { en: "Size" } = int(1)
    field extra { en: "Extra" } = text(9).nullable()
    field state { en: "State" } {
        open = { en: "Open" }
        "done" = { en: "Done" }
    }
    relation order { en: "Order" } = Order
}
`)
    assert.match(code, /@NivoField\(z\.string\(\)\.min\(1\)\.max\(20\), \{ indexed: true, unique: true, title: \{ en: "Guest" \}, \}\) guest!: string/)
    assert.match(code, /\) size!: number/)
    assert.match(code, /const Visit_extra = z\.string\(\)\.max\(9\)\.nullable\(\)/)
    assert.match(code, /extra!: z\.infer<typeof Visit_extra>/)
    assert.match(code, /state!: "open" \| "done"/)
    assert.match(code, /labels: \{ open: \{ en: "Open" \}, "done": \{ en: "Done" \}, \}/)
    assert.match(code, /@NivoRelation\(\(\) => Order, \{ title: \{ en: "Order" \}, \}\) order!: Id<Order>/)
})

test("records, package, and lists written in TypeScript", () => {
    const code = flat(`use Visit from "./v.nivo"
records Starters of Visit {
    by = "code"
}
export const ALL = [Starters]
package SpaPackage {
    package = { key: "spa", version: "0.1.0", author: "nivo" }
    workspaces = [W]
}
`)
    assert.match(code, /import \{ Visit \} from "\.\/v\.ts"/)
    assert.match(code, /export class Starters extends NivoRecords\(Visit, \{ by: "code", \}\) \{\}/)
    assert.match(code, /export default class SpaPackage extends NivoPackage\(\{/)
    assert.match(code, /export const ALL = \[Starters\]/)
})

test("spans become objects wherever an expression stands, and nowhere in texts or code", () => {
    const code = flat(`export const kept = 1
harness H {
    a = 5s
    b = { quiet: 30m, list: [12h, 2d] }
    c = "after 5s"
    d = \`\${1} 2d\`
    e = /5s/u
    method() { return "5s" }
}
`)
    assert.match(code, /a: \{ seconds: 5 \}/)
    assert.match(code, /b: \{ quiet: \{ minutes: 30 \}, list: \[\{ hours: 12 \}, \{ days: 2 \}\] \}/)
    assert.match(code, /c: "after 5s"/)
    assert.match(code, /d: `\$\{1\} 2d`/)
    assert.match(code, /e: \/5s\/u/)
    assert.match(code, /method: \(\) => \{ return "5s" \}/)
})

test("a name the file declares is not imported from the SDK", () => {
    const code = good(`use secret from "./own.ts"
user U {
    email = secret("X")
}
`).code
    assert.doesNotMatch(code, /import \{[^}]*secret[^}]*\} from "@starci/)
})

test("the fixtures of every block compile to TypeScript that parses", () => {
    for (const name of ["declarations.nivo", "flows.nivo"]) good(fixture(name))
})

test("the source map covers the generated lines", () => {
    const result = compile(fixture("flows.nivo"), { fileName: "flows.nivo" })
    assert.equal(result.map.version, 3)
    assert.deepEqual(result.map.sources, ["flows.nivo"])
    assert.equal(result.map.file, "flows.ts")
    assert.ok(result.map.mappings.split(";").length >= result.code.trimEnd().split("\n").length)
    const source = fixture("flows.nivo").split("\n")
    for (const part of ["guest: input.guest, code", "return { noted:", "noted: z.boolean()", "s.queue[0].people > 4"]) {
        const at = result.code.indexOf(part)
        assert.ok(at >= 0, part)
        const { line, column } = result.originalPositionOf(at)
        const word = part.startsWith("s.") ? "state" : part.startsWith("noted:") ? "noted" : part.split(/\W/u)[0]!
        assert.ok(source[line - 1]!.slice(column - 1).startsWith(word), `${part} -> ${line}:${column} ${source[line - 1]}`)
    }
})

test("pascal", () => {
    assert.equal(pascal("after-send"), "AfterSend")
})

test("a name may be used under another name, and a block may hold its one member on its line", () => {
    const code = flat(`use Visit as SpaVisit, Other from "./v.nivo"
cell c {
    input { text = text(9) }
    output {}
    run(input) { return {} }
}
`)
    assert.match(code, /import \{ Visit as SpaVisit, Other \} from "\.\/v\.ts"/)
    assert.match(code, /input: z\.strictObject\(\{ text: z\.string\(\)\.max\(9\), \}\), output: z\.strictObject\(\{\}\)/)
})
