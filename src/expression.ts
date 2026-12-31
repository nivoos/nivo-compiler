/** The TypeScript right of `=`, made into what the generated file says: spans, `state`, and the type words. */
import ts from "typescript"
import { Code } from "./diagnostic.js"
import { synth, type Piece } from "./rope.js"
import { isReference, scopes } from "./scope.js"
import type { Source } from "./source.js"
import { maskSpans, parseTs, type Expr } from "./ts-bridge.js"

export interface Rewrite {
    /** What a free `state` is renamed to. */
    readonly state?: string
    /** Read `text(..)`, `int(..)`, `list(..)` and `Schema.member` as schemas. */
    readonly types?: boolean
    /** A list at the top is written the way `WorkflowState` wants it. */
    readonly stateList?: boolean
}

const UNITS: Readonly<Record<string, string>> = { s: "seconds", m: "minutes", h: "hours", d: "days" }
const PREFIX = "_="

export const TYPE_WORDS = new Set(["text", "int", "number", "money", "bool", "one_of", "list", "id", "date", "datetime"])

export const BROKEN = "(undefined as never)"

interface Parsed {
    readonly node: ts.Expression
    readonly file: ts.SourceFile
}

/** The tree of an expression that TypeScript could read. */
export const treeOf = (source: Source, expr: Expr): Parsed | undefined => {
    if (expr.broken || expr.end <= expr.start) return undefined
    const { file } = parseTs(PREFIX + maskSpans(source.text.slice(expr.start, expr.end)))
    const statement = file.statements[0]
    if (statement === undefined || !ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) return undefined
    return { node: statement.expression.right, file }
}

/** The offset in the source of the start of a node of `treeOf`. */
export const startIn = (expr: Expr, parsed: Parsed, node: ts.Node): number => expr.start + node.getStart(parsed.file) - PREFIX.length
export const endIn = (expr: Expr, node: ts.Node): number => expr.start + node.end - PREFIX.length

/** A renderer of the nodes of one parsed expression. */
export const rendererOf = (source: Source, expr: Expr, parsed: Parsed, how: Rewrite) => {
    const declared = scopes()
    const start = (node: ts.Node): number => startIn(expr, parsed, node)
    const end = (node: ts.Node): number => endIn(expr, node)
    const copy = (from: number, to: number): Piece => ({ text: source.text.slice(from, to), at: from, copy: true })

    const free = (node: ts.Node): node is ts.Identifier => ts.isIdentifier(node) && isReference(node) && !declared(node)

    /** The node with what stands between its children copied as it is. */
    const through = (node: ts.Node): [Piece[], number] => {
        const out: Piece[] = []
        let from = start(node)
        node.forEachChild((child) => {
            if (child.pos < 0 || child.end <= child.pos) return
            const at = start(child)
            if (at < from) return
            out.push(copy(from, at))
            const [pieces, consumed] = visit(child)
            out.push(...pieces)
            from = consumed
        })
        // A span at the end of a node has taken its unit letter, which lies after the node.
        const reached = Math.max(from, end(node))
        out.push(copy(from, reached))
        return [out, reached]
    }

    /** The pieces of a node and the source offset they reach. */
    const visit = (node: ts.Node): [Piece[], number] => {
        if (ts.isNumericLiteral(node)) {
            const unit = UNITS[source.text[end(node)] ?? ""]
            const after = source.text[end(node) + 1] ?? ""
            if (unit !== undefined && !/[\w$]/u.test(after) && !/\s/u.test(source.text[end(node)] ?? "")) {
                const amount = source.text.slice(start(node), end(node))
                return [[synth(`{ ${unit}: `, start(node)), copy(start(node), end(node)), synth(" }", start(node) + amount.length)], end(node) + 1]
            }
        }
        if (how.state !== undefined && ts.isShorthandPropertyAssignment(node) && node.name.text === "state" && !declared(node.name)) {
            return [[synth(`state: ${how.state}`, start(node))], end(node)]
        }
        if (how.state !== undefined && free(node) && node.text === "state") return [[synth(how.state, start(node))], end(node)]
        if (how.types === true && ts.isCallExpression(node) && free(node.expression) && TYPE_WORDS.has(node.expression.text)) {
            return [typeWord(node, node.expression.text), end(node)]
        }
        return through(node)
    }

    /** A node at a place where a schema is wanted: `Schema.member` reads the shape. */
    const schema = (node: ts.Expression): Piece[] => {
        if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text !== "z") {
            return [...visit(node.expression)[0], synth(".shape.", start(node.name)), copy(start(node.name), end(node.name))]
        }
        return visit(node)[0]
    }

    const typeWord = (node: ts.CallExpression, word: string): Piece[] => {
        const at = start(node)
        const args = node.arguments
        const value = (index: number): Piece[] => (args[index] === undefined ? [] : visit(args[index])[0])
        const call = (name: string, index: number): Piece[] => (args[index] === undefined ? [] : [synth(`.${name}(`, start(args[index])), ...value(index), synth(")", end(args[index]))])
        const bad = (usage: string): Piece[] => {
            source.report(at, Code.NeedsType, `write \`${usage}\``)
            return [synth("z.any()", at)]
        }
        const count = args.length
        if (word === "text") {
            if (count < 1 || count > 3) return bad('text(max), text(min, max) or text(min, max, "default")')
            return count === 1
                ? [synth("z.string()", at), ...call("max", 0)]
                : [synth("z.string()", at), ...call("min", 0), ...call("max", 1), ...call("default", 2)]
        }
        if (word === "int" || word === "number" || word === "money") {
            if (count > 3) return bad(`${word}(min, max, default)`)
            const base = word === "int" ? "z.number().int()" : word === "number" ? "z.number()" : "nivoMoney()"
            return [synth(base, at), ...call("min", 0), ...call("max", 1), ...call("default", 2)]
        }
        if (word === "bool") {
            if (count > 1) return bad("bool() or bool(true)")
            return [synth("z.boolean()", at), ...call("default", 0)]
        }
        if (word === "date" || word === "datetime") {
            if (count > 0) return bad(`${word}()`)
            return [synth(word === "date" ? "nivoDate()" : "nivoDateTime()", at)]
        }
        if (word === "one_of") {
            if (count < 1) return bad('one_of("a", "b")')
            return [synth("z.enum([", at), ...args.flatMap((_each, index) => [...(index === 0 ? [] : [synth(", ", start(args[index]!))]), ...value(index)]), synth("])", end(node) - 1)]
        }
        if (word === "id") {
            if (count !== 1) return bad("id(Object)")
            return [synth("idOf(", at), ...value(0), synth(")", end(node) - 1)]
        }
        const [item, most] = args
        if (item === undefined || most === undefined || count !== 2) return bad("list(type, max)")
        if (how.stateList === true && node === parsed.node) {
            return [synth("list(", at), ...schema(item), synth(", { max: ", start(most)), ...value(1), synth(" })", end(node) - 1)]
        }
        return [synth("z.array(", at), ...schema(item), synth(").max(", start(most)), ...value(1), synth(")", end(node) - 1)]
    }

    return { visit: (node: ts.Node): Piece[] => visit(node)[0], schema, start, end, copy }
}

/** The pieces of a whole expression. */
export const render = (source: Source, expr: Expr, how: Rewrite = {}): Piece[] => {
    const parsed = treeOf(source, expr)
    if (parsed === undefined) return [synth(BROKEN, expr.start)]
    const renderer = rendererOf(source, expr, parsed, how)
    return how.types === true ? renderer.schema(parsed.node) : renderer.visit(parsed.node)
}

/** Whether the expression reads `state` without declaring it. */
export const readsState = (source: Source, expr: Expr): boolean => {
    const parsed = treeOf(source, expr)
    if (parsed === undefined) return false
    const declared = scopes()
    const look = (node: ts.Node): boolean =>
        (ts.isIdentifier(node) && node.text === "state" && isReference(node) && !declared(node)) || ts.forEachChild(node, look) === true
    return look(parsed.node)
}

/** The word a string literal or a bare name expression holds. */
export const wordOf = (source: Source, expr: Expr): string | undefined => {
    const parsed = treeOf(source, expr)
    if (parsed === undefined) return undefined
    if (ts.isStringLiteralLike(parsed.node)) return parsed.node.text
    const text = source.text.slice(expr.start, expr.end)
    return /^[A-Za-z_$][\w$]*(?:-[\w$]+)*$/u.test(text) ? text : undefined
}
