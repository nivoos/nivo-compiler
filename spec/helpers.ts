import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import ts from "typescript"
import { compile, type CompileResult } from "../src/compile.js"
import { Code } from "../src/diagnostic.js"

export const fixture = (name: string): string => readFileSync(join(import.meta.dirname, "..", "..", "spec", "fixtures", name), "utf8").replace(/\r\n/gu, "\n")

/** What TypeScript's parser says is wrong with the generated code. */
export const syntaxFaults = (code: string): string[] =>
    (ts.transpileModule(code, {
        reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, experimentalDecorators: false },
    }).diagnostics ?? []).map((each) => ts.flattenDiagnosticMessageText(each.messageText, " "))

export const good = (text: string): CompileResult => {
    const result = compile(text)
    assert.deepEqual(result.diagnostics, [])
    assert.deepEqual(syntaxFaults(result.code), [])
    return result
}

/** The generated code with every run of blanks made one, so a spec may name a stretch of it. */
export const flat = (text: string): string => good(text).code.replace(/\s+/gu, " ")

export const faults = (text: string): string[] => {
    const result = compile(text)
    assert.ok(!result.diagnostics.some((each) => each.code === Code.Internal), JSON.stringify(result.diagnostics))
    return result.diagnostics.map((each) => `${each.line}:${each.column} ${each.code}`)
}

export const workflowOf = (steps: string, state = ""): string => `namespace spa
workflow w {
    version = 1
    title = { en: "W" }
    description = { en: "D" }
    icon = "record"
    subject = Subject.each
    state {
        name = text(100)
        count = int(0)
        items = list(Item, 10)
        current = Item
${state}
    }
${steps}
}
`
