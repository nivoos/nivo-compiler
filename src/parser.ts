/** Lines and blocks. Embedded TypeScript is handed to TypeScript's own parser (ts-bridge). */
import type { Block, Name, Node, TopNode, Tree } from "./ast.js"
import { Code } from "./diagnostic.js"
import type { Source } from "./source.js"
import { bodyAt, expressionAt, statementAt, type Expr } from "./ts-bridge.js"

const NAME = "[A-Za-z_$][\\w$]*(?:-[\\w$]+)*"
const KEY = `(?:${NAME}|"(?:[^"\\\\]|\\\\.)*")`
const TOP_TS = /^(?:export\b|import\b|interface\s|const\s|let\s|function\s|async\s+function\s|declare\s|type\s+[\w$]+\s*(?:<[^{]*>)?\s*=)/u
const MAX_DEPTH = 40

interface Line {
    readonly index: number
    /** Offset of the first character that is not blank. */
    readonly at: number
    readonly indent: number
    readonly text: string
}

class Parser {
    private next = 0
    private unclosedReported = false
    /** Set while the one member of a `{ member }` line is read: its closing brace may follow it. */
    private oneLine = false

    constructor(private readonly source: Source) {}

    private line(): Line | undefined {
        const { source } = this
        while (this.next < source.starts.length) {
            const index = this.next
            const indent = source.indentOf(index)
            const at = source.lineStart(index) + indent
            const text = source.text.slice(at, source.lineEnd(index)).trimEnd()
            if (text === "" || text.startsWith("#") || text.startsWith("//")) {
                this.next += 1
                continue
            }
            if (text.startsWith("/*")) {
                const close = source.text.indexOf("*/", at + 2)
                if (close < 0) {
                    source.report(at, Code.UnclosedComment, "this comment is not closed")
                    this.next = source.starts.length
                } else {
                    this.next = source.lineIndex(close) + 1
                }
                continue
            }
            return { index, at, indent, text }
        }
        return undefined
    }

    /** Moves past everything up to and including the line that holds `offset`. */
    private consume(offset: number): void {
        this.next = Math.max(this.next + 1, this.source.lineIndex(offset) + 1)
    }

    /** Only blanks and comments may follow `offset` on its line. */
    private finish(offset: number, broken = false): void {
        this.consume(offset)
        if (broken) return
        const rest = this.source.text.slice(offset, this.source.lineEnd(this.source.lineIndex(offset)))
        if (this.oneLine && /^\s*\}\s*(?:(?:\/\/|#).*)?$/u.test(rest)) return
        const extra = /^(\s*;?\s*)(?!\/\/|#|\/\*)(\S)/u.exec(rest)
        if (extra !== null) this.source.report(offset + (extra[1]?.length ?? 0), Code.TrailingText, "nothing may follow here on the same line")
    }

    top(): Tree {
        const items: TopNode[] = []
        let namespace: Name | undefined
        for (let line = this.line(); line !== undefined; line = this.line()) {
            const space = /^namespace\s+([\w.-]+)\s*$/u.exec(line.text)
            if (space !== null) {
                namespace = this.name(line, space[1] ?? "")
                this.consume(line.at)
            } else if (/^use\s/u.test(line.text)) {
                this.use(line, items)
            } else if (TOP_TS.test(line.text)) {
                const statement = statementAt(this.source, line.at)
                items.push({ type: "statement", start: line.at, end: statement.end, broken: statement.broken, at: line.at })
                this.consume(Math.max(line.at, statement.end - 1))
            } else if (line.text === "}") {
                this.source.report(line.at, Code.ExtraBrace, "this `}` closes nothing")
                this.consume(line.at)
            } else {
                const node = this.member(line, 0)
                if (node?.type === "block") items.push(node)
                else if (node !== undefined) this.source.report(line.at, Code.Misplaced, "only declarations, `use`, `namespace` and TypeScript stand at the top of a file")
            }
        }
        return { namespace, items }
    }

    private name(line: Line, text: string, from = 0): Name {
        return { text, at: line.at + Math.max(0, line.text.indexOf(text, from)) }
    }

    private use(line: Line, items: TopNode[]): void {
        const match = /^use\s+(type\s+)?([\w$\s,]+?)\s+from\s+("[^"\n]*"|'[^'\n]*')\s*;?$/u.exec(line.text)
        this.consume(line.at)
        if (match === null) {
            this.source.report(line.at, Code.BadUse, 'write `use Name, Other from "./file.nivo"`')
            return
        }
        let search = 3
        const names = (match[2] ?? "")
            .split(",")
            .map((each) => each.trim())
            .filter((each) => each !== "")
            .map((each) => {
                const [, original = each, local] = /^([\w$]+)\s+as\s+([\w$]+)$/u.exec(each) ?? []
                const name = this.name(line, original, search)
                search = line.text.indexOf(each, search) + each.length
                return local === undefined ? name : { ...name, as: this.name(line, local, line.text.indexOf(each) + original.length) }
            })
        const from = (match[3] ?? "").slice(1, -1)
        items.push({ type: "use", names, from: this.name(line, from, search), typeOnly: match[1] !== undefined, at: line.at })
    }

    /** The members of an open block, up to its `}`. */
    private members(head: Line, depth: number): Node[] {
        const out: Node[] = []
        let indented = false
        for (;;) {
            const line = this.line()
            if (line === undefined) {
                if (!this.unclosedReported) this.source.report(head.at, Code.UnclosedBlock, "this block is not closed: a `}` is missing")
                this.unclosedReported = true
                return out
            }
            if (/^\}\s*(?:(?:\/\/|#).*)?$/u.test(line.text)) {
                // A brace left of the block it would close belongs to an outer block: this one was never closed.
                if (line.indent < head.indent && !this.unclosedReported) {
                    this.source.report(head.at, Code.UnclosedBlock, "this block is not closed: a `}` is missing")
                    this.unclosedReported = true
                    return out
                }
                this.consume(line.at)
                return out
            }
            // In a block whose members were indented, a new block back at the head's own indentation means the `}` was forgotten.
            if (indented && line.indent <= head.indent && /^[a-z][\w-]*\s+[A-Za-z_$][\w$-]*(?:\s+of\s+[\w$]+)?\s*\{$/u.test(line.text)) {
                if (!this.unclosedReported) this.source.report(head.at, Code.UnclosedBlock, "this block is not closed: a `}` is missing")
                this.unclosedReported = true
                return out
            }
            indented ||= line.indent > head.indent
            const node = this.member(line, depth)
            if (node !== undefined) out.push(node)
        }
    }

    /** The members after a head line that ends with `{`, or none after `{}`. */
    private block(line: Line, brace: number, depth: number): Node[] {
        const rest = line.text.slice(brace + 1).trim()
        this.consume(line.at)
        if (/^\}\s*(?:(?:\/\/|#).*)?$/u.test(rest)) return []
        const inner = /^(.*\S)\s*\}\s*(?:(?:\/\/|#)[^}]*)?$/u.exec(rest)
        if (inner !== null && depth < MAX_DEPTH && !this.oneLine) {
            const at = line.at + line.text.indexOf(rest, brace + 1)
            const head = this.next
            this.oneLine = true
            const node = this.member({ index: line.index, at, indent: line.indent, text: line.text.slice(at - line.at) }, depth + 1)
            this.oneLine = false
            this.next = head
            return node === undefined ? [] : [node]
        }
        if (rest !== "" && !/^(?:\/\/|#)/u.test(rest)) {
            this.source.report(line.at + brace + 1, Code.TrailingText, "members of a block stand on their own lines")
        }
        if (depth >= MAX_DEPTH) {
            this.source.report(line.at, Code.Misplaced, "blocks are nested too deeply")
            this.next = this.source.starts.length
            return []
        }
        return this.members(line, depth + 1)
    }

    private expression(line: Line, column: number, label = false): Expr {
        return expressionAt(this.source, line.at + column, line.indent, label)
    }

    /** The rest of the line that holds `offset`, and its offset. */
    private rest(offset: number): { readonly text: string; readonly at: number } {
        const text = this.source.text.slice(offset, this.source.lineEnd(this.source.lineIndex(offset)))
        const blank = text.length - text.trimStart().length
        return { text: text.trim(), at: offset + blank }
    }

    private member(line: Line, depth: number): Node | undefined {
        const { text, at } = line
        let match: RegExpExecArray | null

        // name(params) {
        match = new RegExp(`^(${NAME})\\s*\\(([^()]*)\\)\\s*\\{`, "u").exec(text)
        if (match !== null) {
            const open = at + match[0].length - 1
            const found = bodyAt(this.source, open, line.indent, match[1] ?? "")
            // An unclosed body is told once; the member still stands, so nothing says it is missing.
            const body = found ?? { open, close: open, broken: true }
            if (found === undefined) this.skipTo(line)
            else this.finish(body.close + 1, body.broken)
            const start = at + text.indexOf("(") + 1
            return { type: "code", name: this.name(line, match[1] ?? ""), params: { start, end: start + (match[2]?.length ?? 0) }, body, at }
        }

        // call = Target { ... }   use = Target
        match = new RegExp(`^(call|use)\\s*=\\s*([A-Za-z_$][\\w$]*)\\s*(?=\\{|$)`, "u").exec(text)
        if (match !== null) {
            const target = this.name(line, match[2] ?? "", text.indexOf("="))
            if (text[match[0].length] !== "{") {
                this.consume(at)
                return { type: "call", target, at }
            }
            const args = this.expression(line, match[0].length)
            this.finish(args.end, args.broken)
            return { type: "call", target, args, at }
        }

        // key = value
        match = new RegExp(`^(${KEY})\\s*=(?![=>])`, "u").exec(text)
        if (match !== null) {
            const value = this.expression(line, match[0].length)
            this.finish(value.end, value.broken)
            return { type: "assign", key: this.name(line, match[1] ?? ""), value, at }
        }

        // case -> step words
        match = new RegExp(`^(${KEY})\\s*->\\s*(${NAME})`, "u").exec(text)
        if (match !== null) {
            const name = this.name(line, match[1] ?? "")
            const to = this.name(line, match[2] ?? "", text.indexOf("->") + 2)
            const rest = text.slice(match[0].length).trim()
            if (rest === "" || /^(?:\/\/|#)/u.test(rest)) {
                this.consume(at)
                return { type: "road", case: name, to, at }
            }
            const label = this.expression(line, match[0].length)
            this.finish(label.end, label.broken)
            return { type: "road", case: name, to, label, at }
        }

        match = new RegExp(`^(field|relation)\\s+(${NAME})\\s*(?=\\{)`, "u").exec(text)
        if (match !== null) return this.field(line, match, depth)

        match = /^row\s*(?=\{)/u.exec(text)
        if (match !== null) {
            const label = this.expression(line, match[0].length, true)
            const after = this.rest(label.end)
            if (!after.text.startsWith("=")) {
                this.source.report(after.at, Code.Missing, "write `row {words} = value`")
                this.consume(label.end)
                return undefined
            }
            const value = expressionAt(this.source, after.at + 1, line.indent)
            this.finish(value.end, value.broken)
            return { type: "row", label, value, at }
        }

        match = new RegExp(`^(choice|end)\\s+(${NAME})\\s*=(?![=>])`, "u").exec(text)
        if (match !== null) {
            const value = this.expression(line, match[0].length)
            this.finish(value.end, value.broken)
            return { type: "entry", word: match[1] === "end" ? "end" : "choice", name: this.name(line, match[2] ?? "", (match[1] ?? "").length), value, at }
        }

        match = new RegExp(`^start\\s+(${NAME})\\s*=\\s*([A-Za-z_$][\\w$]*)\\s*(?=\\{)`, "u").exec(text)
        if (match !== null) {
            const args = this.expression(line, match[0].length)
            const after = this.rest(args.end)
            const name = this.name(line, match[1] ?? "", 5)
            const target = this.name(line, match[2] ?? "", text.indexOf("="))
            if (/^if\s/u.test(after.text)) {
                const condition = expressionAt(this.source, after.at + 2, line.indent)
                this.finish(condition.end, condition.broken)
                return { type: "start", name, target, args, condition, at }
            }
            this.finish(args.end, args.broken)
            return { type: "start", name, target, args, at }
        }

        match = /^(on\s+(event|schedule|command|webhook|becomes)|take|becomes)\s+(?=\S)/u.exec(text)
        if (match !== null) return this.trigger(line, match, depth)

        // kind name {   kind name of target {   name {
        match = new RegExp(`^(${NAME})(?:\\s+(${NAME}))??(?:\\s+of\\s+([A-Za-z_$][\\w$]*))?\\s*\\{`, "u").exec(text)
        if (match !== null) {
            const kind = this.name(line, match[1] ?? "")
            const name = match[2] === undefined ? undefined : this.name(line, match[2], kind.text.length)
            const of = match[3] === undefined ? undefined : this.name(line, match[3], text.indexOf(" of ") + 4)
            const children = this.block(line, match[0].length - 1, depth)
            return { type: "block", kind, name, of, children, at } satisfies Block
        }

        this.source.report(at, Code.UnknownLine, text.includes("=") || text.includes("->")
            ? "this line is not understood: check the name left of `=` or `->`"
            : "this line is not understood: a member is `name = value`, a block is `kind name {`")
        this.consume(at)
        return undefined
    }

    private field(line: Line, match: RegExpExecArray, depth: number): Node | undefined {
        const { at } = line
        const title = this.expression(line, match[0].length, true)
        const after = this.rest(title.end)
        const tail = /^((?:\s*[a-z]+)*?)\s*(=|\{)/u.exec(after.text)
        const name = this.name(line, match[2] ?? "", (match[1] ?? "").length)
        const relation = match[1] === "relation"
        if (tail === null) {
            this.source.report(after.at, Code.Missing, "write `field name {words} = type`, or `{` and one line per choice")
            this.consume(title.end)
            return undefined
        }
        const modifiers: Name[] = []
        for (const word of (tail[1] ?? "").matchAll(/[a-z]+/gu)) modifiers.push({ text: word[0], at: after.at + word.index })
        const mark = after.at + tail[0].length - 1
        if (tail[2] === "=") {
            const value = expressionAt(this.source, mark + 1, line.indent)
            this.finish(value.end, value.broken)
            return { type: "field", relation, name, title, modifiers, value, at }
        }
        const choices = this.block(line, mark - line.at, depth)
        return { type: "field", relation, name, title, modifiers, choices, at }
    }

    private trigger(line: Line, match: RegExpExecArray, depth: number): Node | undefined {
        const { at, text } = line
        const word = match[1]?.startsWith("on") === true ? "on" : match[1] === "take" ? "take" : "becomes"
        const source = word === "on" ? (match[2] as "event" | "schedule" | "command" | "webhook" | "becomes") : word
        // The subject stops at `when` or `{`; `X { }` is no TypeScript there, so a bare name is cut by hand.
        const bare = /^([A-Za-z_$][\w$]*|"(?:[^"\\]|\\.)*")(?=\s*(?:\{|when\b|$))/u.exec(text.slice(match[0].length))
        const from = at + match[0].length
        const subject: Expr = bare === null ? this.expression(line, match[0].length) : { start: from, end: from + bare[0].length, broken: false }
        let after = this.rest(subject.end)
        let when: Expr | undefined
        if (/^when\s/u.test(after.text)) {
            when = expressionAt(this.source, after.at + 4, line.indent)
            after = this.rest(when.end)
        }
        let children: Node[] = []
        const brace = after.at - at
        if (after.text.startsWith("{") && this.source.lineIndex(after.at) === line.index) {
            children = this.block(line, brace, depth)
        } else if (after.text.startsWith("{")) {
            const index = this.source.lineIndex(after.at)
            const start = this.source.lineStart(index)
            const rest = this.source.text.slice(start, this.source.lineEnd(index)).trim()
            this.next = index
            children = this.block({ ...line, index, at: start + this.source.indentOf(index), text: rest }, rest.lastIndexOf("{"), depth)
        } else {
            this.finish(when?.end ?? subject.end, subject.broken || when?.broken === true)
        }
        return { type: "source", word, source, subject, when, children, at }
    }

    /** After an unclosed body: goes on at the next line left of the member, where the outer block continues. */
    private skipTo(head: Line): void {
        this.next = head.index + 1
        for (let line = this.line(); line !== undefined && line.indent >= head.indent; line = this.line()) this.next += 1
        this.unclosedReported = true
    }
}

export const parse = (source: Source): Tree => new Parser(source).top()
