/** `nivo fmt`: blocks indented by four, `=` and `->` lined up, embedded TypeScript moved as a whole and never rewritten. */
import ts from "typescript"
import type { Node, TopNode } from "./ast.js"
import { compile } from "./compile.js"
import type { Diagnostic } from "./diagnostic.js"
import { parse } from "./parser.js"
import { Source } from "./source.js"
import { maskSpans, parseTs, type Expr } from "./ts-bridge.js"

export interface FormatResult {
    readonly text: string
    readonly diagnostics: ReadonlyArray<Diagnostic>
}

interface Layout {
    /** Lines that continue the TypeScript or comment begun on an earlier line: line -> that first line. */
    readonly follows: Map<number, number>
    /** Lines that start inside a text literal, which keep their blanks. */
    readonly frozen: Set<number>
    /** Lines that hold one member: line -> offset of its `=` or `->` in the line's text. */
    readonly sign: Map<number, "=" | "->">
}

const layoutOf = (source: Source): Layout => {
    const layout: Layout = { follows: new Map(), frozen: new Set(), sign: new Map() }
    const span = (from: number, to: number): void => {
        const first = source.lineIndex(from)
        const head = layout.follows.get(first) ?? first
        for (let line = first + 1; line <= source.lineIndex(Math.max(from, to - 1)); line += 1) layout.follows.set(line, head)
    }
    const literals = (text: string, offset: number, prefix: number): void => {
        const { file } = parseTs(text)
        const look = (node: ts.Node): void => {
            if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isTemplateExpression(node)) {
                const from = offset + node.getStart(file) - prefix
                const to = offset + node.end - prefix
                for (let line = source.lineIndex(from) + 1; source.lineStart(line) < to && line < source.starts.length; line += 1) layout.frozen.add(line)
            }
            ts.forEachChild(node, look)
        }
        look(file)
    }
    const expression = (at: number, expr: Expr | undefined): void => {
        if (expr === undefined) return
        span(at, expr.end)
        literals(`_=${maskSpans(source.text.slice(expr.start, expr.end))}`, expr.start, 2)
    }
    const nodes = (list: ReadonlyArray<Node>): void => {
        for (const node of list) {
            const oneLine = (end: number): boolean => source.lineIndex(node.at) === source.lineIndex(Math.max(node.at, end - 1))
            if (node.type === "block") nodes(node.children)
            else if (node.type === "assign") {
                expression(node.at, node.value)
                if (oneLine(node.value.end)) layout.sign.set(source.lineIndex(node.at), "=")
            } else if (node.type === "call") expression(node.at, node.args)
            else if (node.type === "code") {
                span(node.at, node.body.close + 1)
                literals(`const _ = () => ${source.text.slice(node.body.open, node.body.close + 1)}`, node.body.open, 16)
            } else if (node.type === "road") {
                expression(node.at, node.label)
                if (node.label === undefined || oneLine(node.label.end)) layout.sign.set(source.lineIndex(node.at), "->")
            } else if (node.type === "field") {
                expression(node.at, node.title)
                expression(node.at, node.value)
                if (node.choices !== undefined) nodes(node.choices)
            } else if (node.type === "row") {
                expression(node.at, node.label)
                expression(node.at, node.value)
            } else if (node.type === "entry") {
                expression(node.at, node.value)
                if (oneLine(node.value.end)) layout.sign.set(source.lineIndex(node.at), "=")
            } else if (node.type === "start") {
                expression(node.at, node.args)
                expression(node.at, node.condition)
            } else {
                expression(node.at, node.subject)
                expression(node.at, node.when)
                nodes(node.children)
            }
        }
    }
    const top: ReadonlyArray<TopNode> = parse(source).items
    for (const item of top) {
        if (item.type === "statement") {
            span(item.start, item.end)
            literals(source.text.slice(item.start, item.end), item.start, 0)
        } else if (item.type === "block") nodes(item.children)
    }
    for (let at = source.text.indexOf("/*"); at >= 0; at = source.text.indexOf("/*", at + 2)) {
        const line = source.lineIndex(at)
        const close = source.text.indexOf("*/", at + 2)
        if (close >= 0 && at === source.lineStart(line) + source.indentOf(line) && !layout.follows.has(line)) span(at, close + 2)
    }
    return layout
}

interface Line {
    text: string
    readonly indent: number
    readonly sign?: "=" | "->" | undefined
}

const align = (lines: Line[]): void => {
    for (let from = 0; from < lines.length; ) {
        const first = lines[from]!
        let to = from + 1
        while (first.sign !== undefined && lines[to]?.sign === first.sign && lines[to]?.indent === first.indent) to += 1
        if (first.sign !== undefined) {
            const sign = first.sign
            const split = lines.slice(from, to).map((line) => {
                const found = new RegExp(`^((?:(?:choice|end)\\s+)?(?:"(?:[^"\\\\]|\\\\.)*"|[^\\s=-]+(?:-[^\\s=>-]+)*))\\s*${sign}\\s*(.*)$`, "u").exec(line.text)
                return found === null ? undefined : { left: found[1]!, right: found[2]! }
            })
            const width = Math.max(0, ...split.map((each) => each?.left.length ?? 0))
            split.forEach((each, index) => {
                if (each !== undefined) lines[from + index]!.text = `${each.left.padEnd(width)} ${sign} ${each.right}`
            })
        }
        from = to
    }
}

const layOut = (source: Source): string => {
    const layout = layoutOf(source)
    const out: Line[] = []
    const shift = new Map<number, number>()
    let depth = 0
    let blank = false
    let opened = true
    for (let index = 0; index < source.starts.length; index += 1) {
        const raw = source.text.slice(source.lineStart(index), source.lineEnd(index))
        const head = layout.follows.get(index)
        if (layout.frozen.has(index)) {
            out.push({ text: raw, indent: 0 })
            continue
        }
        const body = raw.trim()
        if (head !== undefined) {
            const indent = Math.max(0, source.indentOf(index) + (shift.get(head) ?? 0))
            out.push({ text: body === "" ? "" : raw.slice(source.indentOf(index)).trimEnd(), indent: body === "" ? 0 : indent })
            continue
        }
        if (body === "") {
            blank = true
            continue
        }
        const closes = /^\}\s*(?:(?:\/\/|#).*)?$/u.test(body)
        if (closes) depth = Math.max(0, depth - 1)
        if (blank && !opened && !closes) out.push({ text: "", indent: 0 })
        blank = false
        const indent = depth * 4
        shift.set(index, indent - source.indentOf(index))
        out.push({ text: body, indent, sign: layout.sign.get(index) })
        opened = false
        const code = body.replace(/\s+(?:\/\/|#)[^"'`]*$/u, "")
        if (code.endsWith("{") && !body.startsWith("#") && !body.startsWith("//") && layout.follows.get(index + 1) !== index) {
            depth += 1
            opened = true
        }
    }
    align(out)
    return `${out.map((line) => (line.text === "" ? "" : " ".repeat(line.indent) + line.text)).join("\n").replace(/\n+$/u, "")}\n`
}

const squeeze = (code: string): string => code.replace(/\s+/gu, "")

/** The formatted text; the text as it came when the file has faults or formatting would change what it means. */
export const format = (text: string, fileName = "input.nivo"): FormatResult => {
    const before = compile(text, { fileName })
    if (before.diagnostics.length > 0) return { text, diagnostics: before.diagnostics }
    try {
        const made = layOut(new Source(text, fileName))
        const after = compile(made, { fileName })
        const same = after.diagnostics.length === 0 && squeeze(after.code) === squeeze(before.code)
        return { text: same ? made : text, diagnostics: [] }
    } catch (error) {
        const source = new Source(text, fileName)
        source.internal(error)
        return { text, diagnostics: source.diagnostics }
    }
}
