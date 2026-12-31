/** A workflow: its cells, its state, one class for each step and end, and the workflow class. */
import ts from "typescript"
import type { Assign, Block, Call, Code as CodeNode, Entry as EntryNode, Name, Node, Road, Row, Source as Trigger, Start } from "./ast.js"
import { Code } from "./diagnostic.js"
import {
    bodyPieces,
    claim,
    constTexts,
    entry,
    isAssign,
    keyText,
    lambda,
    literal,
    memberEntry,
    misplaced,
    schemaObject,
    unique,
    valueOf,
    type Context,
    type Entry,
} from "./emit-core.js"
import { BROKEN, readsState, render, rendererOf, treeOf, wordOf, type Rewrite } from "./expression.js"
import { kebab, pascal, snake } from "./names.js"
import { synth, type Piece } from "./rope.js"
import type { Expr } from "./ts-bridge.js"

type StepKind = "step" | "form" | "ask" | "wait" | "if" | "after" | "switch" | "loop" | "call" | "parallel" | "end"
const STEP_KINDS = new Set<string>(["step", "form", "ask", "wait", "if", "after", "switch", "loop", "call", "parallel", "end"])

interface Step {
    readonly kind: StepKind
    readonly name: Name
    readonly id: string
    readonly at: number
    readonly children: ReadonlyArray<Node>
    /** `end done = words` */
    readonly words?: Expr | undefined
}

const STATE: Rewrite = { state: "s" }
/** Members of a step that are about the step; every other member of a step with code belongs to its cell. */
const STEP_WORDS = new Set(["title", "description", "door", "approval", "into", "next", "enabledBy", "at", "goOnAnyway", "cell", "use", "input"])

class Workflow {
    private readonly steps: Step[] = []
    private readonly byName = new Map<string, Step>()
    private state: Block | undefined
    private readonly id: string
    private readonly stateClass: string
    private readonly own: ReadonlyArray<Assign>

    constructor(
        private readonly context: Context,
        private readonly block: Block,
    ) {
        const name = block.name ?? { text: `workflow-${block.at}`, at: block.at }
        if (block.name === undefined) context.source.report(block.at, Code.Missing, "a workflow needs a name: `workflow name {`")
        this.id = pascal(name.text).replace(/^(?=\d)/u, "_")
        this.stateClass = `${this.id}State`
        claim(context, name, this.id)
        claim(context, name, this.stateClass)
        const own: Assign[] = []
        for (const node of block.children) {
            if (node.type === "assign") own.push(node)
            else if (node.type === "block" && node.kind.text === "state" && node.name === undefined) {
                if (this.state !== undefined) context.source.report(node.at, Code.Duplicate, "`state` is written twice")
                this.state = node
            } else if (node.type === "block" && STEP_KINDS.has(node.kind.text)) this.add(node.kind.text as StepKind, node.name, node.at, node.children)
            else if (node.type === "entry" && node.word === "end") this.add("end", node.name, node.at, [], node.value)
            else misplaced(context, node, "a workflow")
        }
        unique(context, own)
        this.own = own
    }

    private add(kind: StepKind, name: Name | undefined, at: number, children: ReadonlyArray<Node>, words?: Expr): void {
        if (name === undefined) {
            this.context.source.report(at, Code.Missing, `\`${kind}\` needs a name: \`${kind} name {\``)
            return
        }
        if (this.byName.has(name.text)) {
            this.context.source.report(name.at, Code.Duplicate, `there are two steps named \`${name.text}\``)
            return
        }
        const step: Step = { kind, name, id: pascal(name.text).replace(/^(?=\d)/u, "_"), at, children, words }
        claim(this.context, name, step.id)
        this.byName.set(name.text, step)
        this.steps.push(step)
    }

    private report(at: number, code: string, message: string): void {
        this.context.source.report(at, code, message)
    }

    private missing(step: Step, what: string): void {
        this.report(step.at, Code.Missing, `${step.kind} \`${step.name.text}\` needs ${what}`)
    }

    private assign(step: Step, key: string): Assign | undefined {
        return step.children.find((node): node is Assign => isAssign(node, key))
    }

    /** The class of the step a road names; a road to a missing step is refused with the names that are. */
    private road(name: string, at: number): string {
        const step = this.byName.get(name)
        if (step !== undefined) return step.id
        this.report(at, Code.UnknownRoad, `there is no step \`${name}\`; there are: ${[...this.byName.keys()].join(", ")}`)
        return BROKEN
    }

    private roadOf(expr: Expr): string {
        const word = wordOf(this.context.source, expr)
        if (word === undefined) {
            if (!expr.broken) this.report(expr.start, Code.UnknownRoad, "write the name of a step here")
            return BROKEN
        }
        return this.road(word, expr.start)
    }

    private way(road: Road): Piece[] {
        const target = synth(this.road(road.to.text, road.to.at), road.to.at)
        if (road.label === undefined) return [target]
        return [synth("way(", road.at), target, synth(", ", road.label.start), ...valueOf(this.context, road.label), synth(")", road.label.end)]
    }

    /** `(s) => (expr)`, with `state` read from `s`. A function written in the file is left as it is. */
    private fromState(expr: Expr): Piece[] {
        const { source } = this.context
        const parsed = treeOf(source, expr)
        if (parsed !== undefined && (ts.isArrowFunction(parsed.node) || ts.isFunctionExpression(parsed.node))) return render(source, expr, STATE)
        return [synth("(s) => (", expr.start), ...render(source, expr, STATE), synth(")", expr.end)]
    }

    /** A value that may be fixed or read from the state (`by`, `timeout`). */
    private maybeState(expr: Expr): Piece[] {
        return readsState(this.context.source, expr) ? this.fromState(expr) : valueOf(this.context, expr)
    }

    /* ---- types of the state ---- */

    private stateEntry(name: string): Assign | undefined {
        return this.state?.children.find((node): node is Assign => node.type === "assign" && node.key.text === name)
    }

    private stateNames(): string {
        return (this.state?.children ?? []).flatMap((node) => (node.type === "assign" ? [node.key.text] : [])).join(", ")
    }

    /** The schema of what `state.a[0].b` reads, or `undefined` when the expression is no such path. */
    private typeOfPath(expr: Expr): Piece[] | undefined {
        const { source } = this.context
        const parsed = treeOf(source, expr)
        if (parsed === undefined) return undefined
        const path: Array<{ readonly name?: string; readonly at: number }> = []
        const renderer = rendererOf(source, expr, parsed, {})
        let node: ts.Expression = parsed.node
        for (;;) {
            if (ts.isNonNullExpression(node)) node = node.expression
            else if (ts.isPropertyAccessExpression(node)) {
                path.unshift({ name: node.name.text, at: renderer.start(node.name) })
                node = node.expression
            } else if (ts.isElementAccessExpression(node) && ts.isNumericLiteral(node.argumentExpression)) {
                path.unshift({ at: renderer.start(node.argumentExpression) })
                node = node.expression
            } else break
        }
        const first = path.shift()
        if (!ts.isIdentifier(node) || node.text !== "state" || first?.name === undefined) return undefined
        const found = this.stateEntry(first.name)
        if (found === undefined) {
            this.report(first.at, Code.UnknownState, `the state has no \`${first.name}\`; it has: ${this.stateNames()}`)
            return [synth("z.any()", expr.start)]
        }
        const type = treeOf(source, found.value)
        if (type === undefined) return [synth("z.any()", expr.start)]
        const entryRenderer = rendererOf(source, found.value, type, { types: true })
        let current: ts.Expression | undefined = type.node
        const item = (of: ts.Expression | undefined): ts.Expression | undefined =>
            of !== undefined && ts.isCallExpression(of) && ts.isIdentifier(of.expression) && of.expression.text === "list" ? of.arguments[0] : undefined
        let made: Piece[] | undefined
        for (const part of path) {
            const element: ts.Expression | undefined = item(current)
            if (part.name === undefined) {
                if (element !== undefined) current = element
                else {
                    made = [...(made ?? entryRenderer.schema(current ?? type.node)), synth(".element", part.at)]
                    current = undefined
                }
            } else if (part.name === "length" && element !== undefined) {
                return [synth("z.number().int()", expr.start)]
            } else {
                made = [...(made ?? entryRenderer.schema(current ?? type.node)), synth(`.shape.${part.name}`, part.at)]
                current = undefined
            }
        }
        return made ?? entryRenderer.schema(current ?? type.node)
    }

    /** The `input { }` of a step with code: the schema of its cell and what the step reads for it. */
    private cellInput(step: Step, block: Block): { readonly schema: Piece[]; readonly read: Piece[] } {
        unique(this.context, block.children)
        const schemas: Entry[] = []
        const reads: Entry[] = []
        for (const node of block.children) {
            if (node.type !== "assign") {
                misplaced(this.context, node, "`input`")
                continue
            }
            const { value } = node
            const parsed = treeOf(this.context.source, value)
            let type = this.typeOfPath(value)
            let read: Piece[] = render(this.context.source, value, STATE)
            if (type === undefined && parsed !== undefined) {
                const call = parsed.node
                if (ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === "of" && call.arguments.length === 2) {
                    const renderer = rendererOf(this.context.source, value, parsed, { types: true })
                    type = renderer.schema(call.arguments[0]!)
                    read = rendererOf(this.context.source, value, parsed, STATE).visit(call.arguments[1]!)
                } else if (ts.isStringLiteral(call)) {
                    type = [synth("z.literal(", value.start), ...valueOf(this.context, value), synth(")", value.end)]
                    read = [...read, synth(" as const", value.end)]
                } else if (ts.isNumericLiteral(call)) type = [synth("z.number()", value.start)]
                else if (call.kind === ts.SyntaxKind.TrueKeyword || call.kind === ts.SyntaxKind.FalseKeyword) type = [synth("z.boolean()", value.start)]
                else {
                    this.report(value.start, Code.NeedsType, `say the type of this input: \`${node.key.text} = of(text(100), ...)\`, or read a \`state\` path`)
                }
            }
            schemas.push(entry(keyText(node.key), node.key.at, type ?? [synth("z.any()", value.start)]))
            reads.push(entry(keyText(node.key), node.key.at, read))
        }
        return {
            schema: [synth("z.strictObject(", block.at), ...literal(schemas, block.at, 0), synth(")", block.at)],
            read: [synth(`(s) => (`, step.at), ...literal(reads, block.at, 1), synth(")", block.at)],
        }
    }

    /* ---- doors, takes ---- */

    private only(node: Assign, param: string): Piece[] {
        return [synth(`(${param}) => (`, node.value.start), ...render(this.context.source, node.value, STATE), synth(")", node.value.end)]
    }

    private trigger(node: Trigger): Piece[] {
        const { context } = this
        const param = { event: "event", schedule: "tick", command: "command", webhook: "body", becomes: "record", take: "event" }[node.source]
        const allowed = new Set(["only", "map", "key", "title", ...(node.source === "webhook" ? ["body", "once"] : [])])
        unique(context, node.children)
        const options: Entry[] = []
        for (const child of node.children) {
            const name = child.type === "assign" ? child.key.text : child.type === "block" && child.name === undefined ? child.kind.text : undefined
            if (name === undefined || !allowed.has(name)) {
                misplaced(context, child, `an \`on ${node.source}\` trigger`)
                continue
            }
            if (child.type === "assign" && (name === "only" || name === "map" || name === "once")) {
                options.push(entry(name, child.key.at, this.only(child, param)))
            } else if (child.type === "block" && name === "body") options.push(entry(name, child.at, schemaObject(context, child, 2)))
            else {
                const made = memberEntry(context, child, "a trigger", 2)
                if (made !== undefined) options.push(made)
            }
        }
        const subject = valueOf(context, node.subject)
        const out: Piece[] = [synth(`On.${node.source}(`, node.at), ...subject]
        if (node.source === "becomes") {
            if (node.when === undefined) this.report(node.at, Code.Missing, "write `on becomes Record when condition`")
            else out.push(synth(", (record) => (", node.when.start), ...render(context.source, node.when, STATE), synth(")", node.when.end))
        }
        if (options.length > 0) out.push(synth(", ", node.at), ...literal(options, node.at, 3))
        out.push(synth(")", node.at))
        return out
    }

    private door(block: Block): Entry {
        const { context } = this
        const triggers = block.children.filter((node): node is Trigger => node.type === "source" && node.word === "on")
        const rest = block.children.filter((node) => !triggers.includes(node as Trigger))
        unique(context, rest)
        let data: Piece[] | undefined
        const members: Entry[] = []
        for (const node of rest) {
            if (node.type === "assign" && node.key.text === "data") data = valueOf(context, node.value, true)
            else if (node.type === "block" && node.kind.text === "data" && node.name === undefined) data = schemaObject(context, node, 2)
            else if (node.type === "assign" && node.key.text === "collect") {
                const key = wordOf(context.source, node.value)
                if (key === undefined || this.stateEntry(key) === undefined) {
                    this.report(node.value.start, Code.UnknownState, `the state has no such list; it has: ${this.stateNames()}`)
                } else members.push(entry("fill", node.key.at, [synth(`(s, input) => { s.${key}.push(input) }`, node.value.start)]))
            } else {
                const made = memberEntry(context, node, "`door`", 2)
                if (made !== undefined) members.push(made)
            }
        }
        if (data === undefined) this.report(block.at, Code.Missing, "a door needs `data`")
        if (!rest.some((node) => isAssign(node, "title"))) this.report(block.at, Code.Missing, "a door needs `title`")
        if (triggers.length > 0) {
            const list: Piece[] = [synth("[\n", block.at)]
            for (const each of triggers) list.push(synth("            ", each.at), ...this.trigger(each), synth(",\n", each.at))
            list.push(synth("        ]", block.at))
            members.push(entry("triggers", block.at, list))
        }
        return entry("door", block.at, [
            synth(`${this.stateClass}.door(`, block.at),
            ...(data ?? [synth("z.strictObject({})", block.at)]),
            synth(", ", block.at),
            ...literal(members, block.at, 2),
            synth(")", block.at),
        ])
    }

    private take(node: Trigger): Piece[] {
        const { context } = this
        let write: CodeNode | undefined
        let only: Assign | undefined
        for (const child of node.children) {
            if (child.type === "code" && child.name.text === "write") write = child
            else if (child.type === "assign" && child.key.text === "only" && node.word === "take") only = child
            else misplaced(context, child, `\`${node.word}\``)
        }
        const subject = valueOf(context, node.subject)
        if (node.word === "take") {
            const second = write === undefined ? undefined : context.source.text.slice(write.params.start, write.params.end).split(",")[1]
            const param = second === undefined ? "event" : second.split(":")[0]!.trim()
            const out: Piece[] = [synth(`${this.stateClass}.take(`, node.at), ...subject, synth(", ", node.at)]
            out.push(...(write === undefined ? [synth("() => {}", node.at)] : lambda(context, write)))
            if (only !== undefined) out.push(synth(", { only: ", only.key.at), ...this.only(only, param), synth(" }", only.value.end))
            out.push(synth(")", node.at))
            return out
        }
        if (node.when === undefined) this.report(node.at, Code.Missing, "write `becomes Record when condition`")
        const out: Piece[] = [synth(`${this.stateClass}.becomes(`, node.at), ...subject, synth(", (record, s) => (", node.at)]
        out.push(...(node.when === undefined ? [synth("false", node.at)] : render(context.source, node.when, STATE)), synth(")", node.at))
        if (write !== undefined) out.push(synth(", ", write.at), ...lambda(context, write))
        out.push(synth(")", node.at))
        return out
    }

    private takes(step: Step): Entry[] {
        const nodes = step.children.filter((node): node is Trigger => node.type === "source" && node.word !== "on")
        if (nodes.length === 0) return []
        const list: Piece[] = [synth("[\n", step.at)]
        for (const each of nodes) list.push(synth("        ", each.at), ...this.take(each), synth(",\n", each.at))
        list.push(synth("    ]", step.at))
        return [entry("take", nodes[0]!.at, list)]
    }

    /* ---- steps ---- */

    /** The members of a step every kind shares: title, description, door, and settings given by name. */
    private shared(step: Step, allowed: ReadonlyArray<string>): Entry[] {
        const { context } = this
        const names = new Set(["title", "description", ...allowed])
        const out: Entry[] = []
        unique(context, step.children)
        for (const node of step.children) {
            if (node.type === "block" && node.name === undefined && node.kind.text === "door") out.push(this.door(node))
            else if (node.type === "assign") {
                const key = node.key.text
                if (!names.has(key)) {
                    this.report(node.key.at, Code.Misplaced, `\`${key}\` is not a member of \`${step.kind}\`; it takes: ${[...names, "door"].join(", ")}`)
                } else if (["title", "description"].includes(key)) out.push(entry(key, node.key.at, valueOf(context, node.value)))
                else if (key === "by" || key === "timeout") out.push(entry(key, node.key.at, this.maybeState(node.value)))
                else if (["when", "over", "until", "to", "say", "at"].includes(key)) out.push(entry(key, node.key.at, this.fromState(node.value)))
                else if (key === "into" || key === "item") {
                    const word = wordOf(context.source, node.value)
                    if (word === undefined || this.stateEntry(word) === undefined) {
                        this.report(node.value.start, Code.UnknownState, `the state has no \`${word ?? "such key"}\`; it has: ${this.stateNames()}`)
                    }
                    out.push(entry(key, node.key.at, [synth(JSON.stringify(word ?? ""), node.value.start)]))
                } else if (["approval", "enabledBy", "goOnAnyway", "max", "carriedFrom"].includes(key)) {
                    out.push(entry(key, node.key.at, render(context.source, node.value, STATE)))
                }
            }
        }
        return out
    }

    private onlyNodes(step: Step, types: ReadonlyArray<(node: Node) => boolean>): void {
        for (const node of step.children) {
            if (node.type === "assign") continue
            if (node.type === "block" && node.name === undefined && node.kind.text === "door") continue
            if (!types.some((fits) => fits(node))) misplaced(this.context, node, `\`${step.kind}\``)
        }
    }

    private next(step: Step): string {
        const node = this.assign(step, "next")
        if (node !== undefined) return this.roadOf(node.value)
        this.missing(step, "`next = step-name`")
        return BROKEN
    }

    private open(step: Step, base: string, members: ReadonlyArray<Entry>, before: ReadonlyArray<Piece> = []): void {
        const { out } = this.context
        out.add(synth(`export class ${step.id} extends ${this.stateClass}.${base}(`, step.at))
        out.add(before)
        out.add(literal(members, step.at, 0), synth(")", step.at))
    }

    private oneWay(step: Step): void {
        const next = this.assign(step, "next")
        const target = this.next(step)
        this.context.out.add(synth(" {\n    next = ", step.at), synth(target, next?.value.start ?? step.at), synth("\n}\n\n", step.at))
    }

    /** The cell a step runs, and what the step reads for it. Writes the cell of a step that has code. */
    private cellOf(step: Step, cellClasses: Map<Step, string>): { readonly cell: Piece; readonly input: Piece[] } {
        const { context } = this
        const call = step.children.find((node): node is Call => node.type === "call")
        const run = step.children.find((node): node is CodeNode => node.type === "code" && node.name.text === "run")
        const given = this.assign(step, "input")
        const block = step.children.find((node): node is Block => node.type === "block" && node.kind.text === "input" && node.name === undefined)
        const lambdaOf = (expr: Expr): Piece[] => [synth("(s) => (", expr.start), ...constTexts(context, expr, "s"), synth(")", expr.end)]
        if (run !== undefined) {
            if (call !== undefined) this.report(call.at, Code.Misplaced, "a step either has its own `run` or uses a cell, not both")
            const read = block !== undefined ? this.cellInput(step, block).read : given !== undefined ? lambdaOf(given.value) : [synth("() => ({})", step.at)]
            return { cell: synth(cellClasses.get(step) ?? BROKEN, run.at), input: read }
        }
        if (call === undefined) {
            this.missing(step, "`run(input, reach) { ... }` or `call = Cell { ... }`")
            return { cell: synth(BROKEN, step.at), input: [synth("() => ({})", step.at)] }
        }
        let input: Piece[] = [synth("() => ({})", step.at)]
        if (call.args !== undefined) input = lambdaOf(call.args)
        else if (given !== undefined) input = lambdaOf(given.value)
        else if (block !== undefined) input = this.cellInput(step, block).read
        return { cell: synth(call.target.text, call.target.at), input }
    }

    private cellName(step: Step): Name {
        const node = this.assign(step, "cell")
        if (node === undefined) return step.name
        const word = wordOf(this.context.source, node.value)
        if (word === undefined) this.report(node.value.start, Code.Missing, "the name of a cell is one word: `cell = read-comment`")
        return { text: word ?? step.name.text, at: node.value.start }
    }

    /** `export class X extends Cell({...}).run(...)` for every step that holds its own code. */
    private cells(): Map<Step, string> {
        const { context } = this
        const classes = new Map<Step, string>()
        const stepClasses = new Set(this.steps.map((step) => step.id))
        for (const step of this.steps) {
            if (step.kind !== "step") continue
            const run = step.children.find((node): node is CodeNode => node.type === "code" && node.name.text === "run")
            if (run === undefined) continue
            const name = this.cellName(step)
            let id = pascal(name.text).replace(/^(?=\d)/u, "_")
            if (stepClasses.has(id)) id = `${id}Cell`
            claim(context, name, id)
            classes.set(step, id)
            const members: Entry[] = []
            const key = context.namespace === undefined ? kebab(name.text) : `${context.namespace}.${kebab(name.text)}`
            members.push(entry("key", name.at, JSON.stringify(key)))
            const title = this.assign(step, "title")
            if (title !== undefined) members.push(entry("title", title.key.at, valueOf(context, title.value)))
            for (const node of step.children) {
                if (node.type === "source" || node.type === "call" || (node.type === "code" && node.name.text === "run")) continue
                const word = node.type === "assign" ? node.key.text : node.type === "block" && node.name === undefined ? node.kind.text : node.type === "code" ? node.name.text : undefined
                if (word === "input") {
                    if (node.type === "block") members.push(entry("input", node.at, this.cellInput(step, node).schema))
                    continue
                }
                if (word === undefined || STEP_WORDS.has(word)) continue
                const made = memberEntry(context, node, "a cell", 0)
                if (made !== undefined) members.push(made)
            }
            const { start, end } = run.params
            context.out.add(synth(`export class ${id} extends Cell(`, step.at), literal(members, step.at, 0))
            context.out.add(
                synth(").run((", run.at),
                [{ text: context.source.text.slice(start, end), at: start, copy: true }],
                synth(") => ", end),
                bodyPieces(context, run),
                synth(") {}\n\n", run.body.close),
            )
        }
        return classes
    }

    private stepClass(step: Step, cellClasses: Map<Step, string>): void {
        const { context } = this
        const { out } = context
        const roads = step.children.filter((node): node is Road => node.type === "road")
        const code = (node: Node): boolean => node.type === "code"
        switch (step.kind) {
            case "step": {
                const { cell, input } = this.cellOf(step, cellClasses)
                const ownsCell = cellClasses.has(step)
                const allowed = ["title", "description", "into", "approval", "enabledBy", "at", "goOnAnyway", "next", "cell", "use", "input"]
                const cellWords = ownsCell
                    ? step.children.flatMap((node) => (node.type === "assign" ? [node.key.text] : []))
                    : []
                const members = this.shared(step, [...allowed, ...cellWords]).filter((each) => each.key !== "input")
                members.push(entry("input", step.at, input))
                this.onlyNodes(step, [(node) => node.type === "call", ...(ownsCell ? [code, (node: Node) => node.type === "block"] : [(node: Node) => node.type === "block" && node.kind.text === "input"])])
                this.open(step, "Run", members, [cell, synth(", ", step.at)])
                return this.oneWay(step)
            }
            case "form": {
                const call = step.children.find((node): node is Call => node.type === "call")
                const members = this.shared(step, ["by", "timeout", "into", "next", "use", "input"])
                const read = this.cellOf(step, cellClasses)
                members.push(entry("input", call?.at ?? step.at, read.input))
                this.onlyNodes(step, [(node) => node.type === "call", (node) => node.type === "block" && node.kind.text === "input"])
                this.open(step, "Form", members, [read.cell, synth(", ", step.at)])
                return this.oneWay(step)
            }
            case "ask": {
                const members = this.shared(step, ["by", "timeout", "to", "say", "approval", "next"])
                const choices = step.children.filter((node): node is EntryNode => node.type === "entry" && node.word === "choice")
                const rows = step.children.filter((node): node is Row => node.type === "row")
                this.onlyNodes(step, [(node) => node.type === "row", (node) => node.type === "entry" && node.word === "choice", (node) => node.type === "source" && node.word !== "on"])
                if (choices.length === 0) this.missing(step, "its choices: `choice key = {words}`")
                members.push(entry("choices", step.at, literal(choices.map((each) => entry(keyText(each.name), each.name.at, valueOf(context, each.value))), step.at, 1)))
                if (rows.length > 0) {
                    const list: Piece[] = [synth("(s) => [\n", rows[0]!.at)]
                    for (const row of rows) {
                        list.push(synth("        { label: ", row.label.start), ...valueOf(context, row.label), synth(", value: ", row.value.start))
                        list.push(...render(context.source, row.value, STATE), synth(" },\n", row.value.end))
                    }
                    list.push(synth("    ]", rows[0]!.at))
                    members.push(entry("rows", rows[0]!.at, list))
                }
                members.push(...this.takes(step))
                this.open(step, "Ask", members)
                return this.oneWay(step)
            }
            case "wait": {
                const members = [...this.shared(step, ["timeout", "next"]), ...this.takes(step)]
                this.onlyNodes(step, [(node) => node.type === "source" && node.word !== "on"])
                this.open(step, "Wait", members)
                return this.oneWay(step)
            }
            case "if": {
                const members = this.shared(step, ["when"])
                this.onlyNodes(step, [(node) => node.type === "road"])
                if (this.assign(step, "when") === undefined) this.missing(step, "`when = condition`")
                const ways = new Map(roads.map((road) => [road.case.text, road]))
                for (const road of roads) {
                    if (road.case.text !== "yes" && road.case.text !== "no") this.report(road.case.at, Code.UnknownRoad, "an `if` has the roads `yes` and `no`")
                }
                if (ways.size !== roads.length) this.report(step.at, Code.Duplicate, `if \`${step.name.text}\` writes a road twice`)
                this.open(step, "If", members)
                out.add(synth(" {\n", step.at))
                for (const side of ["yes", "no"]) {
                    const road = ways.get(side)
                    if (road === undefined) this.missing(step, `a road \`${side} -> step\``)
                    else out.add(synth(`    ${side} = `, road.at), ...this.way(road), synth("\n", road.at))
                }
                out.line("}\n", step.at)
                return
            }
            case "after":
            case "switch": {
                const members = this.shared(step, [step.kind === "after" ? "of" : "value"])
                this.onlyNodes(step, [(node) => node.type === "road"])
                const subject = this.assign(step, step.kind === "after" ? "of" : "value")
                if (subject === undefined) this.missing(step, step.kind === "after" ? "`of = step-name`" : "`value = state.x`")
                if (roads.length === 0) this.missing(step, "at least one road `case -> step`")
                const seen = new Set<string>()
                const cases = roads.map((road) => {
                    const key = keyText(road.case)
                    if (seen.has(key)) this.report(road.case.at, Code.Duplicate, `the road \`${road.case.text}\` is written twice`)
                    seen.add(key)
                    return entry(key, road.case.at, this.way(road))
                })
                this.open(step, "Switch", members)
                const first: Piece[] =
                    subject === undefined
                        ? [synth(BROKEN, step.at)]
                        : step.kind === "after"
                          ? [synth(this.roadOf(subject.value), subject.value.start)]
                          : this.fromState(subject.value)
                out.add(synth(` {\n    route = ${this.stateClass}.${step.kind === "after" ? "after" : "match"}(`, step.at), ...first)
                out.add(synth(", ", step.at), ...literal(cases, step.at, 1), synth(")\n}\n\n", step.at))
                return
            }
            case "loop": {
                const members = this.shared(step, ["over", "until", "item", "max", "body", "next"])
                this.onlyNodes(step, [])
                const body = this.assign(step, "body")
                if (body === undefined) this.missing(step, "`body = step-name`")
                if (this.assign(step, "over") === undefined && this.assign(step, "until") === undefined) this.missing(step, "`over = state.list` or `until = condition`")
                if (this.assign(step, "max") === undefined) this.missing(step, "`max = rounds`")
                const target = body === undefined ? BROKEN : this.roadOf(body.value)
                const next = this.next(step)
                this.open(step, "Loop", members)
                out.add(synth(" {\n    body = ", step.at), synth(target, body?.value.start ?? step.at))
                out.add(synth("\n    next = ", step.at), synth(next, this.assign(step, "next")?.value.start ?? step.at), synth("\n}\n\n", step.at))
                return
            }
            case "call":
            case "parallel": {
                const members = this.shared(step, ["timeout", "carriedFrom", "next"])
                const starts = step.children.filter((node): node is Start => node.type === "start")
                this.onlyNodes(step, [(node) => node.type === "start"])
                if (starts.length === 0) this.missing(step, "`start key = Workflow { ... }`")
                const calls = starts.map((start) => {
                    if (this.stateEntry(start.name.text) === undefined) {
                        this.report(start.name.at, Code.UnknownState, `the state has no \`${start.name.text}\`; it has: ${this.stateNames()}`)
                    }
                    const value: Piece[] = [
                        synth(`${this.stateClass}.call(`, start.at),
                        synth(start.target.text, start.target.at),
                        synth(", (s) => (", start.args.start),
                        ...constTexts(context, start.args, "s"),
                        synth(")", start.args.end),
                    ]
                    if (start.condition !== undefined) {
                        value.push(synth(", { only: (s) => (", start.condition.start), ...render(context.source, start.condition, STATE), synth(") }", start.condition.end))
                    }
                    value.push(synth(")", start.at))
                    return entry(keyText(start.name), start.name.at, value)
                })
                members.push(entry("calls", step.at, literal(calls, step.at, 1)))
                this.open(step, "Call", members)
                return this.oneWay(step)
            }
            case "end": {
                const members: Entry[] = []
                if (step.words !== undefined) members.push(entry("title", step.words.start, valueOf(context, step.words)))
                unique(context, step.children)
                for (const node of step.children) {
                    if (node.type === "assign" && (node.key.text === "output" || node.key.text === "carry")) {
                        members.push(entry(node.key.text, node.key.at, this.fromState(node.value)))
                    } else if (node.type === "assign" && ["title", "description", "reason"].includes(node.key.text)) {
                        members.push(entry(node.key.text, node.key.at, valueOf(context, node.value)))
                    } else misplaced(context, node, "`end`")
                }
                if (!members.some((each) => each.key === "reason")) members.unshift(entry("reason", step.at, JSON.stringify(snake(step.name.text))))
                if (!members.some((each) => each.key === "title")) this.missing(step, "`title = {words}`")
                this.open(step, "End", members)
                out.line(" {}\n", step.at)
                return
            }
        }
    }

    /** The steps a step's class names, so that they are written first. */
    private uses(step: Step): Step[] {
        const names: string[] = []
        for (const node of step.children) {
            if (node.type === "road") names.push(node.to.text)
            else if (node.type === "assign" && ["next", "body", "of"].includes(node.key.text)) {
                const word = wordOf(this.context.source, node.value)
                if (word !== undefined) names.push(word)
            }
        }
        return names.flatMap((name) => this.byName.get(name) ?? [])
    }

    private ordered(): Step[] {
        const out: Step[] = []
        const seen = new Set<Step>()
        const todo: Array<{ readonly step: Step; readonly ready: boolean }> = [...this.steps].reverse().map((step) => ({ step, ready: false }))
        for (let item = todo.pop(); item !== undefined; item = todo.pop()) {
            if (item.ready) out.push(item.step)
            else if (!seen.has(item.step)) {
                seen.add(item.step)
                todo.push({ step: item.step, ready: true })
                for (const used of this.uses(item.step).reverse()) if (!seen.has(used)) todo.push({ step: used, ready: false })
            }
        }
        return out
    }

    write(): void {
        const { context, block } = this
        const { out } = context
        const cells = this.cells()

        const stateEntries: Entry[] = []
        unique(context, this.state?.children ?? [])
        for (const node of this.state?.children ?? []) {
            if (node.type !== "assign") {
                misplaced(context, node, "`state`")
                continue
            }
            stateEntries.push(entry(keyText(node.key), node.key.at, render(context.source, node.value, { types: true, stateList: true })))
        }
        const shared: Entry[] = [entry("state", this.state?.at ?? block.at, literal(stateEntries, this.state?.at ?? block.at, 1))]
        const members: Entry[] = []
        let start: Assign | undefined
        for (const node of this.own) {
            const key = node.key.text
            if (key === "start") start = node
            else if (key === "output") shared.push(entry(key, node.key.at, valueOf(context, node.value, true)))
            else if (key === "previousRuns") shared.push(entry(key, node.key.at, valueOf(context, node.value)))
            else members.push(entry(keyText(node.key), node.key.at, valueOf(context, node.value)))
        }
        out.add(synth(`class ${this.stateClass} extends WorkflowState(`, block.at), literal(shared, block.at, 0), synth(") {}\n\n", block.at))

        for (const step of this.ordered()) this.stepClass(step, cells)

        if (!members.some((each) => each.key === "key")) {
            const name = block.name?.text ?? this.id
            members.unshift(entry("key", block.at, JSON.stringify(context.namespace === undefined ? kebab(name) : `${context.namespace}.${kebab(name)}`)))
        }
        const first = this.steps.find((step) => step.kind !== "end")
        const head = start !== undefined ? this.roadOf(start.value) : (first?.id ?? BROKEN)
        if (start === undefined && first === undefined) this.report(block.at, Code.Missing, "a workflow needs at least one step")
        out.add(synth(`export class ${this.id} extends ${this.stateClass}.Workflow(`, block.at), literal(members, block.at, 0))
        out.add(synth(") {\n    start = ", block.at), synth(head, start?.value.start ?? first?.at ?? block.at))
        out.add(synth(`\n    steps = [${this.steps.map((step) => step.id).join(", ")}]\n}\n\n`, block.at))
    }
}

export const workflow = (context: Context, block: Block): void => new Workflow(context, block).write()
