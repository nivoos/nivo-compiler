/** One file in, TypeScript, a source map and every fault out. It never throws, whatever the text is. */
import type { Diagnostic } from "./diagnostic.js"
import { declaration } from "./emit-declaration.js"
import { claim, type Context } from "./emit-core.js"
import { workflow } from "./emit-workflow.js"
import { importsFor } from "./imports.js"
import { parse } from "./parser.js"
import { originOf, Out, type Segment } from "./rope.js"
import { Source } from "./source.js"
import { sourceMapOf, type SourceMap } from "./sourcemap.js"
import type { Tree } from "./ast.js"

export interface CompileOptions {
    /** The name used in diagnostics and in the source map. */
    readonly fileName?: string
}

export interface CompileResult {
    readonly code: string
    readonly map: SourceMap
    readonly diagnostics: ReadonlyArray<Diagnostic>
    /** Line and column (from 1) in the `.nivo` file of an offset in `code`. */
    originalPositionOf(offset: number): { readonly line: number; readonly column: number }
}

const nivoPath = (from: string): string => from.replace(/\.nivo$/u, ".ts")

const emit = (source: Source, tree: Tree): Out => {
    const out = new Out()
    const context: Context = { source, out, namespace: tree.namespace?.text, taken: new Set() }
    let imported = false
    for (const item of tree.items) {
        if (item.type !== "use") continue
        for (const name of item.names) claim(context, name.as ?? name)
        const names = item.names.map((name) => (name.as === undefined ? name.text : `${name.text} as ${name.as.text}`)).join(", ")
        out.line(`import ${item.typeOnly ? "type " : ""}{ ${names} } from ${JSON.stringify(nivoPath(item.from.text))}`, item.at)
        imported = true
    }
    if (imported) out.line("", 0)
    for (const item of tree.items) {
        if (item.type === "statement") {
            if (item.broken) continue
            const text = source.text.slice(item.start, item.end)
            const fixed = text.replace(/^((?:import|export)\b[^\n]*?\bfrom\s*["'][^"'\n]*)\.nivo(["'])/u, "$1.ts$2")
            if (fixed === text) out.add({ text, at: item.start, copy: true })
            else out.add({ text: fixed, at: item.start, copy: false })
            out.line("\n", item.start)
        } else if (item.type === "block") {
            if (item.kind.text === "workflow") workflow(context, item)
            else declaration(context, item)
        }
    }
    return out
}

export const compile = (text: string, options: CompileOptions = {}): CompileResult => {
    const source = new Source(text, options.fileName ?? "input.nivo")
    let segments: Segment[] = []
    let code = ""
    let header = ""
    try {
        const out = emit(source, parse(source))
        segments = out.segments()
        const body = out.text().replace(/\n+$/u, "\n")
        header = importsFor(body)
        code = header + body
    } catch (error) {
        source.internal(error)
    }
    const shift = header.split("\n").length - 1
    const map = sourceMapOf(source, segments, shift, source.file.replace(/^.*[\\/]/u, "").replace(/\.nivo$/u, ".ts"))
    const diagnostics = [...source.diagnostics].sort((a, b) => a.line - b.line || a.column - b.column)
    return {
        code,
        map,
        diagnostics,
        originalPositionOf: (offset) => source.position(originOf(segments, Math.max(0, offset - header.length))),
    }
}
