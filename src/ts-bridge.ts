/** Every question about embedded TypeScript is answered by TypeScript's own parser, never by counting braces. */
import ts from "typescript"
import { Code } from "./diagnostic.js"
import type { Source } from "./source.js"

const SPAN = /(?<![\w$.])(\d[\d_]*)([smhd])(?![\w$])/gu

/** The text with the unit letter of every span candidate blanked, so TypeScript can read it. The length stays. */
export const maskSpans = (text: string): string => text.replace(SPAN, (_all, amount: string) => `${amount} `)

interface Parsed {
    readonly file: ts.SourceFile
    readonly errors: ReadonlyArray<ts.Diagnostic>
}

export const parseTs = (text: string): Parsed => {
    const file = ts.createSourceFile("part.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    // `parseDiagnostics` is what `ts.transpileModule` itself reads; the public API has no cheaper way to them.
    const errors = (file as ts.SourceFile & { readonly parseDiagnostics?: ReadonlyArray<ts.Diagnostic> }).parseDiagnostics
    return { file, errors: errors ?? [] }
}

const messageOf = (error: ts.Diagnostic): string => ts.flattenDiagnosticMessageText(error.messageText, " ")

/** The offset after `count` lines that begin at the line of `from`. */
const afterLines = (source: Source, from: number, count: number): number =>
    source.lineStart(source.lineIndex(from) + count)

const skipTrivia = (text: string, from: number): number => {
    let at = from
    for (;;) {
        const rest = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)/u.exec(text.slice(at, at + 2000))
        if (rest === null || rest[0] === "") return at
        at += rest[0].length
    }
}

/** An embedded TypeScript expression: where it lies in the file and whether TypeScript could read it. */
export interface Expr {
    readonly start: number
    readonly end: number
    readonly broken: boolean
}

/** The line where an expression with a slip in it must stop: the next line at the member's indentation or left of it. */
const boundaryOf = (source: Source, start: number, indent: number): number => {
    for (let index = source.lineIndex(start) + 1; index < source.starts.length; index += 1) {
        const line = source.text.slice(source.lineStart(index), source.lineEnd(index)).trim()
        if (line === "") continue
        const depth = source.indentOf(index)
        if (depth < indent || (depth === indent && !/^[\]})]/u.test(line))) return source.lineStart(index)
    }
    return source.text.length
}

const PREFIX = "_="

/** `{ words } = value` reads as one assignment to TypeScript; a label stops before its `=`. */
const labelEnd = (statement: ts.Statement): number => {
    if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) return statement.end
    let node: ts.Expression = statement.expression.right
    while (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) node = node.left
    return node.end
}

/** Reads the expression that begins at `from`. `indent` is the indentation of the member that holds it. */
export const expressionAt = (source: Source, from: number, indent: number, label = false): Expr => {
    const start = skipTrivia(source.text, from)
    for (let lines = 4; ; lines *= 4) {
        const chunkEnd = afterLines(source, start, lines)
        const chunk = maskSpans(source.text.slice(start, chunkEnd))
        const { file, errors } = parseTs(PREFIX + chunk)
        const statement = file.statements[0]
        const length = statement === undefined ? 0 : Math.max(0, (label ? labelEnd(statement) : statement.end) - PREFIX.length)
        const whole = chunkEnd >= source.text.length
        if (!whole && length >= chunk.trimEnd().length) continue
        let end = start + Math.min(length, chunk.length)
        // What TypeScript took as the expression must be one on its own; what it says about the text after it is not the expression's fault.
        const alone = parseTs(PREFIX + chunk.slice(0, length))
        // A span the expression ends with: TypeScript read the number, the unit letter follows it.
        if (/\d[smhd]$/u.test(source.text.slice(end - 1, end + 1)) && !/[\w$]/u.test(source.text[end + 1] ?? "")) end += 1
        if (alone.errors.length === 0) return { start, end, broken: false }
        const error = errors[0] ?? alone.errors[0]!
        const boundary = boundaryOf(source, start, indent)
        const part = source.text.slice(start, boundary).trimEnd()
        const again = parseTs(PREFIX + maskSpans(part))
        const first = again.errors[0] ?? error
        const offset = Math.max(0, Math.min((first.start ?? 0) - PREFIX.length, part.length))
        source.report(start + offset, `TS${first.code}`, messageOf(first))
        return { start, end: start + part.length, broken: true }
    }
}

/** A code member: the braces of its body and whether TypeScript could read it. */
export interface Body {
    readonly open: number
    readonly close: number
    readonly broken: boolean
}

const HEAD = "const _ = () => "
const NIVO_MEMBER = /^(?:into|next|approval|yes|no|done)\s*(?:=(?!=)|->)/u

/** The line with a `}` alone at the indentation of the member, where a body with a slip ends. */
const closingLine = (source: Source, open: number, indent: number): number | undefined => {
    for (let index = source.lineIndex(open) + 1; index < source.starts.length; index += 1) {
        const line = source.text.slice(source.lineStart(index), source.lineEnd(index))
        const depth = source.indentOf(index)
        if (depth === indent && line.trim() === "}") return source.lineStart(index) + depth
        if (depth < indent && line.trim() !== "") return undefined
    }
    return undefined
}

/** Whether a body that TypeScript closed has taken in lines that belong to the block around it. */
const swallowed = (source: Source, open: number, close: number, indent: number): boolean => {
    const first = source.lineIndex(open) + 1
    const last = source.lineIndex(close)
    if (last < first || source.indentOf(last) >= indent) return false
    for (let index = first; index < last; index += 1) {
        const line = source.text.slice(source.lineStart(index), source.lineEnd(index)).trim()
        if (source.indentOf(index) <= indent && NIVO_MEMBER.test(line)) return true
    }
    return false
}

/** Reads the body that opens at the brace `open`. Returns `undefined` when it is never closed. */
export const bodyAt = (source: Source, open: number, indent: number, name: string): Body | undefined => {
    const unclosed = (): undefined => {
        source.report(source.lineStart(source.lineIndex(open)) + indent, Code.UnclosedCode, `the code of \`${name}\` is not closed: a \`}\` is missing`)
        return undefined
    }
    for (let lines = 32; ; lines *= 4) {
        const chunkEnd = afterLines(source, open, lines)
        const chunk = source.text.slice(open, chunkEnd)
        const { file, errors } = parseTs(HEAD + chunk)
        const statement = file.statements[0]
        const end = statement === undefined ? 0 : statement.end - HEAD.length
        const whole = chunkEnd >= source.text.length
        const closed = end > 0 && chunk[end - 1] === "}"
        const slip = errors.find((each) => (each.start ?? 0) < HEAD.length + end)
        if (closed && slip === undefined) {
            const close = open + end - 1
            return swallowed(source, open, close, indent) ? unclosed() : { open, close, broken: false }
        }
        if (!whole && (!closed || end >= chunk.trimEnd().length)) continue
        const close = closingLine(source, open, indent)
        if (close === undefined) return unclosed()
        const again = parseTs(HEAD + source.text.slice(open, close + 1))
        const error = again.errors[0] ?? slip
        if (error !== undefined) {
            const offset = Math.max(0, Math.min((error.start ?? 0) - HEAD.length, close - open))
            source.report(open + offset, `TS${error.code}`, messageOf(error))
        }
        return { open, close, broken: true }
    }
}

/** A plain TypeScript statement at the top of a file; returns the offset after it. */
export const statementAt = (source: Source, start: number): { readonly end: number; readonly broken: boolean } => {
    for (let lines = 8; ; lines *= 4) {
        const chunkEnd = afterLines(source, start, lines)
        const chunk = source.text.slice(start, chunkEnd)
        const { file, errors } = parseTs(chunk)
        const statement = file.statements[0]
        const end = statement === undefined ? chunk.length : statement.end
        if (chunkEnd < source.text.length && end >= chunk.trimEnd().length) continue
        const error = errors.find((each) => (each.start ?? 0) < end)
        if (error === undefined) return { end: start + end, broken: false }
        const boundary = boundaryOf(source, start, 0)
        const again = parseTs(source.text.slice(start, boundary).trimEnd()).errors[0] ?? error
        source.report(start + (again.start ?? 0), `TS${again.code}`, messageOf(again))
        return { end: boundary, broken: true }
    }
}
