/** Whatever the text, the compiler answers with faults: it never throws, never fails inside, never hangs. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { compile } from "../src/compile.js"
import { Code } from "../src/diagnostic.js"
import { format } from "../src/format.js"
import { fixture } from "./helpers.js"

const survives = (text: string, what: string): void => {
    const started = performance.now()
    const result = compile(text)
    const failed = result.diagnostics.find((each) => each.code === Code.Internal)
    assert.equal(failed, undefined, `${what}: ${failed?.message}`)
    assert.ok(performance.now() - started < 20_000, `${what} took too long`)
    for (const each of result.diagnostics) assert.ok(each.line >= 1 && each.column >= 1, what)
}

for (const name of ["flows.nivo", "declarations.nivo"]) {
    const good = fixture(name)
    const lines = good.split("\n")

    test(`${name} cut at every line`, () => {
        for (let count = 0; count <= lines.length; count += 1) survives(lines.slice(0, count).join("\n"), `first ${count} lines`)
    })

    test(`${name} with one line taken out`, () => {
        for (let gone = 0; gone < lines.length; gone += 1) survives(lines.filter((_line, index) => index !== gone).join("\n"), `without line ${gone + 1}`)
    })

    test(`${name} with characters flipped`, () => {
        const marks = ['{', "}", "(", ")", "[", "]", '"', "'", "`", "/", "*", "=", ">", ",", "#", "\n", " ", "x", "0", ".", "?", ":"]
        // A fixed walk, so that a fault found once is found again.
        let seed = 7
        const next = (most: number): number => (seed = (seed * 48271) % 2147483647) % most
        for (let round = 0; round < 700; round += 1) {
            const at = next(good.length)
            const mark = marks[next(marks.length)]!
            const text = round % 3 === 0 ? good.slice(0, at) + good.slice(at + 1) : good.slice(0, at) + mark + good.slice(at + (round % 3 === 1 ? 1 : 0))
            survives(text, `round ${round}: ${mark} at ${at}`)
        }
    })
}

test("texts that are no .nivo at all", () => {
    const odd = [
        "",
        "{",
        "}}}}",
        "((((((((",
        "a {".repeat(200),
        "a {\n".repeat(500),
        "x = " + "[".repeat(2000),
        "agent A {\n    a = " + "(".repeat(3000) + "\n}\n",
        "workflow {\n    step {\n",
        "\u0000\u0001\uFFFF",
        "const x = `",
        "cell c {\n    run(",
        "cell c {\n    run() {",
        'row { = }\nfield x { = }\nstart a = B {',
        "on event {\n",
    ]
    for (const text of odd) {
        survives(text, JSON.stringify(text.slice(0, 40)))
        format(text)
    }
})

test("formatting a broken file leaves it as it came", () => {
    const text = "agent A {\n  a = (\n}\n"
    assert.equal(format(text).text, text)
    assert.ok(format(text).diagnostics.length > 0)
})
