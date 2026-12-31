/** Where a run ends is told by TypeScript's parser: braces inside texts, templates, patterns and comments do not count. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { faults, flat, good } from "./helpers.js"

const cellWith = (body: string): string => `cell c {
    title = { en: "C" }
    run(input, reach) {
${body}
    }
    version = 1
}
`

const BODIES: ReadonlyArray<readonly [string, string]> = [
    ["a brace in a text", '        const a = "}"\n        return { a }'],
    ["a brace in a template", "        const a = `} ${\"{\"} }\n}`\n        return { a }"],
    ["a template inside a template", "        const a = `x ${`y ${1} }`} {`\n        return { a }"],
    ["a brace in a pattern", "        const a = /[}{]\\/}/u.test(input.x)\n        return { a }"],
    ["a division that looks like a pattern", "        const a = input.x / 2 / 3\n        return { a: `}` }"],
    ["braces in comments", "        // }\n        /* }\n    }\n        */\n        return {}"],
    ["a closing brace at the member's indentation inside a template", "        return { a: `\n    }\n` }"],
    ["generics and arrows", "        const f = <T,>(x: T): T => x\n        return f<{ a: number }>({ a: 1 })"],
    ["a line that reads like a member", "        let next = 1\n        next = 2\n        return { next }"],
    ["a hash in a text", '        return { a: "# not a comment }" }'],
    ["an object over many lines", "        return {\n            a: {\n                b: [{}],\n            },\n        }"],
]

for (const [what, body] of BODIES) {
    test(`run body: ${what}`, () => {
        const out = good(cellWith(body)).code
        assert.ok(out.includes(body), out)
        assert.match(out, /version: 1,/)
    })
}

test("a body on one line, and a long one", () => {
    assert.match(flat("cell c {\n    run(input) { return { a: '}' } }\n    version = 1\n}\n"), /\.run\(\(input\) => \{ return \{ a: '\}' \} \}\)/)
    const long = Array.from({ length: 400 }, (_, index) => `        const v${index} = "}"`).join("\n")
    good(cellWith(long))
})

test("a value over many lines, with braces in its texts", () => {
    const out = flat('harness H {\n    instructions = [\n        "a }",\n        `b {\n}`,\n    ].join("\\n")\n    other = 1\n}\n')
    assert.match(out, /other: 1,/)
})

test("an unclosed run is told at the line of the run", () => {
    assert.deepEqual(faults("cell c {\n    run(input) {\n        return 1\n    version = 1\n"), ["2:5 NV104"])
})

test("a run whose brace is missing before the next member is told at the line of the run", () => {
    const text = `workflow w {
    step a {
        title = { en: "A" }
        run(input) {
            return 1
        into = x
        next = b
    }
    end b = { en: "B" }
}
`
    assert.ok(faults(text).includes("4:9 NV104"), faults(text).join())
})

test("a slip inside a run is told at its own line", () => {
    const got = faults("cell c {\n    run(input) {\n        const a = (\n        const b = 2\n        return a\n    }\n    version = 1\n}\n")
    assert.equal(got.length, 1, got.join())
    assert.match(got[0]!, /^4:\d+ TS/u)
})

test("a slip in a value is told at its line, not at the head of the block", () => {
    const step = (when: string): string => `workflow w {
    if i {
        title = { en: "I" }
        when = ${when}
        yes -> done { en: "Y" }
        no -> done
    }
    end done = { en: "D" }
}
`
    for (const when of ["1 ===", "(1", "a &&", "[1,", '"x', "x ++ y"]) {
        const got = faults(step(when))
        assert.ok(got.length >= 1 && got.every((each) => each.startsWith("4:")), `${when}: ${got.join()}`)
    }
})
