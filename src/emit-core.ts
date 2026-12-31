/** What every emitter shares: the file being written, the names taken, object literals and code members. */
import ts from "typescript"
import type { Assign, Block, Code as CodeNode, Name, Node } from "./ast.js"
import { Code } from "./diagnostic.js"
import { BROKEN, render, rendererOf, treeOf } from "./expression.js"
import { SCHEMA_MEMBERS } from "./names.js"
import { Out, synth, type Piece } from "./rope.js"
import type { Source } from "./source.js"
import type { Expr } from "./ts-bridge.js"

export interface Context {
    readonly source: Source
    readonly out: Out
    readonly namespace: string | undefined
    /** Every top-level name of the generated file and where it was taken, so that two things never take one. */
    readonly taken: Map<string, number>
}

/** One member of an object literal to be written. */
export interface Entry {
    readonly key: string
    readonly at: number
    readonly value: Piece[]
}

export const entry = (key: string, at: number, value: ReadonlyArray<Piece> | string): Entry => ({
    key,
    at,
    value: typeof value === "string" ? [synth(value, at)] : [...value],
})

export const claim = (context: Context, name: Name | { readonly text: string; readonly at: number }, as = name.text): void => {
    const first = context.taken.get(as)
    if (first === undefined) {
        context.taken.set(as, name.at)
        return
    }
    const line = context.source.position(first).line
    const written = context.source.text.slice(context.source.lineStart(line - 1), context.source.lineEnd(line - 1)).trim().replace(/\s*\{$/u, "")
    context.source.report(name.at, Code.NameClash, `\`${name.text}\` and \`${written}\` (line ${line}) both become \`${as}\` in TypeScript: give one of them another name`)
}

/** A name that may stand as a TypeScript identifier. */
export const identifier = (context: Context, name: Name): string => {
    if (/^[A-Za-z_$][\w$]*$/u.test(name.text)) return name.text
    context.source.report(name.at, Code.NameClash, `\`${name.text}\` cannot be a name here: use letters and digits`)
    return name.text.replace(/[^\w$]/gu, "_").replace(/^(?=\d)/u, "_")
}

/** `{ a: 1, b: 2 }`, one member per line. */
export const literal = (entries: ReadonlyArray<Entry>, at: number, depth: number): Piece[] => {
    if (entries.length === 0) return [synth("{}", at)]
    const pad = "    ".repeat(depth + 1)
    const out: Piece[] = [synth("{\n", at)]
    for (const each of entries) out.push(synth(`${pad}${each.key}: `, each.at), ...each.value, synth(",\n", each.at))
    out.push(synth(`${"    ".repeat(depth)}}`, at))
    return out
}

const QUOTED = /^"/u

/** Refuses a second member of the same name. */
export const unique = (context: Context, nodes: ReadonlyArray<Node>): void => {
    const seen = new Set<string>()
    for (const node of nodes) {
        const name =
            node.type === "assign" ? node.key : node.type === "code" ? node.name : node.type === "block" && node.name === undefined ? node.kind : undefined
        if (name === undefined) continue
        const key = name.text.replace(/^"(.*)"$/u, "$1")
        if (seen.has(key)) context.source.report(name.at, Code.Duplicate, `\`${key}\` is written twice`)
        seen.add(key)
    }
}

export const keyText = (name: Name): string => (QUOTED.test(name.text) || /^[A-Za-z_$][\w$]*$/u.test(name.text) ? name.text : JSON.stringify(name.text))

export const misplaced = (context: Context, node: Node, where: string): void => {
    const what: Readonly<Record<Node["type"], string>> = {
        block: "a block of this kind",
        assign: "a member",
        call: "`call =`",
        code: "a code member",
        road: "a road `->`",
        field: "a field",
        row: "a row",
        entry: "`choice` or `end`",
        start: "`start`",
        source: "a trigger",
    }
    context.source.report(node.at, Code.Misplaced, `${what[node.type]} does not belong in ${where}`)
}

/** A body in braces as the file has it. */
export const bodyPieces = (context: Context, node: CodeNode): Piece[] => {
    if (node.body.broken) return [synth("{ return undefined as never }", node.body.open)]
    const { open, close } = node.body
    return [{ text: context.source.text.slice(open, close + 1), at: open, copy: true }]
}

/** `(params) => { ... }` */
export const lambda = (context: Context, node: CodeNode): Piece[] => {
    const { start, end } = node.params
    return [synth("(", start), { text: context.source.text.slice(start, end), at: start, copy: true }, synth(") => ", end), ...bodyPieces(context, node)]
}

export const valueOf = (context: Context, expr: Expr, types = false): Piece[] => render(context.source, expr, types ? { types: true } : {})

/** A literal in which every top-level text keeps its literal type, as a cell input wants it. */
export const constTexts = (context: Context, expr: Expr, state: string | undefined): Piece[] => {
    const how = state === undefined ? {} : { state }
    const parsed = treeOf(context.source, expr)
    if (parsed === undefined) return [synth(BROKEN, expr.start)]
    const renderer = rendererOf(context.source, expr, parsed, how)
    const { node } = parsed
    if (!ts.isObjectLiteralExpression(node)) return renderer.visit(node)
    const out: Piece[] = []
    let from = renderer.start(node)
    for (const property of node.properties) {
        if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.initializer)) continue
        const at = renderer.start(property.initializer)
        const to = renderer.end(property.initializer)
        out.push(...through(context, expr, how, from, at), renderer.copy(at, to), synth(" as const", to))
        from = to
    }
    if (from === renderer.start(node)) return renderer.visit(node)
    out.push(...through(context, expr, how, from, renderer.end(node)))
    return out
}

/** A stretch between two texts of a literal, with `state` renamed. */
const through = (context: Context, expr: Expr, how: { readonly state?: string }, from: number, to: number): Piece[] => {
    const parsed = treeOf(context.source, expr)!
    const renderer = rendererOf(context.source, expr, parsed, how)
    const all = renderer.visit(parsed.node)
    const out: Piece[] = []
    for (const piece of all) {
        if (!piece.copy) {
            if (piece.at >= from && piece.at < to) out.push(piece)
            continue
        }
        const start = Math.max(from, piece.at)
        const end = Math.min(to, piece.at + piece.text.length)
        if (end > start) out.push({ text: piece.text.slice(start - piece.at, end - piece.at), at: start, copy: true })
    }
    return out
}

export const schemaObject = (context: Context, block: Block, depth: number): Piece[] => {
    unique(context, block.children)
    const entries: Entry[] = []
    for (const node of block.children) {
        if (node.type === "assign") entries.push(entry(keyText(node.key), node.key.at, valueOf(context, node.value, true)))
        else if (node.type === "block" && node.name === undefined) entries.push(entry(keyText(node.kind), node.at, schemaObject(context, node, depth + 1)))
        else misplaced(context, node, "a schema")
    }
    return [synth("z.strictObject(", block.at), ...literal(entries, block.at, depth), synth(")", block.at)]
}

/** The entry of one ordinary member: a value, a nested object, a schema block or a method. */
export const memberEntry = (context: Context, node: Node, where: string, depth: number): Entry | undefined => {
    if (node.type === "assign") {
        return entry(keyText(node.key), node.key.at, valueOf(context, node.value, SCHEMA_MEMBERS.has(node.key.text)))
    }
    if (node.type === "code") return entry(node.name.text, node.name.at, lambda(context, node))
    if (node.type === "block" && node.name === undefined) {
        if (SCHEMA_MEMBERS.has(node.kind.text)) return entry(node.kind.text, node.at, schemaObject(context, node, depth + 1))
        unique(context, node.children)
        return entry(node.kind.text, node.at, literal(entries(context, node.children, where, depth + 1), node.at, depth + 1))
    }
    misplaced(context, node, where)
    return undefined
}

export const entries = (context: Context, nodes: ReadonlyArray<Node>, where: string, depth: number): Entry[] => {
    const out: Entry[] = []
    for (const node of nodes) {
        const made = memberEntry(context, node, where, depth)
        if (made !== undefined) out.push(made)
    }
    return out
}

export const isAssign = (node: Node, key: string): node is Assign => node.type === "assign" && node.key.text === key
