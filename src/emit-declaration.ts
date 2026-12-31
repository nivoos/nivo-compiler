/** Declarations: one general rule (`kind Name {}` is a class of the SDK), and the few blocks with a form of their own. */
import ts from "typescript"
import type { Block, Field, Node } from "./ast.js"
import { Code } from "./diagnostic.js"
import {
    bodyPieces,
    claim,
    entries,
    entry,
    identifier,
    isAssign,
    keyText,
    literal,
    misplaced,
    schemaObject,
    unique,
    valueOf,
    type Context,
    type Entry,
} from "./emit-core.js"
import { treeOf } from "./expression.js"
import { kebab, KINDS, pascal, type Kind } from "./names.js"
import { synth, type Piece } from "./rope.js"

const requireName = (context: Context, block: Block): { readonly text: string; readonly at: number } => {
    if (block.name !== undefined) return block.name
    context.source.report(block.at, Code.Missing, `\`${block.kind.text}\` needs a name: \`${block.kind.text} Name {\``)
    return { text: `Unnamed${block.at}`, at: block.at }
}

const requireOf = (context: Context, block: Block, usage: string): string => {
    if (block.of !== undefined) return block.of.text
    context.source.report(block.at, Code.Missing, `write \`${usage}\``)
    return "(undefined as never)"
}

const noOf = (context: Context, block: Block): void => {
    if (block.of !== undefined) context.source.report(block.of.at, Code.Misplaced, `\`${block.kind.text}\` takes no \`of\``)
}

/** `key: "<namespace>.name"` when the block does not write one. */
const defaultKey = (context: Context, block: Block, kind: Kind, name: string): Entry[] => {
    if (kind.key === undefined || block.children.some((node) => isAssign(node, "key"))) return []
    const own = kind.factory === "Workspace" ? "workspace" : kebab(name)
    const key = kind.key === "namespaced" && context.namespace !== undefined ? `${context.namespace}.${own}` : own
    return [entry("key", block.at, JSON.stringify(key))]
}

const general = (context: Context, block: Block, kind: Kind): void => {
    const name = requireName(context, block)
    const id = identifier(context, name)
    claim(context, name, id)
    noOf(context, block)
    unique(context, block.children)
    const chain = kind.chain ?? []
    const chained = block.children.filter((node) => node.type === "code" && chain.includes(node.name.text))
    const members = [...defaultKey(context, block, kind, id), ...entries(context, block.children.filter((node) => !chained.includes(node)), `\`${block.kind.text}\``, 0)]
    const { out } = context
    out.add(synth(`export class ${id} extends ${kind.factory}(`, block.at), literal(members, block.at, 0), synth(")", block.at))
    for (const method of chain) {
        const node = chained.find((each) => each.type === "code" && each.name.text === method)
        if (node === undefined || node.type !== "code") continue
        const { start, end } = node.params
        out.add(
            synth(`.${method}((`, node.at),
            [{ text: context.source.text.slice(start, end), at: start, copy: true }],
            synth(") => ", end),
            bodyPieces(context, node),
            synth(")", node.body.close),
        )
    }
    if (kind.factory === "Cell" && !chained.some((each) => each.type === "code" && each.name.text === "run")) {
        context.source.report(block.at, Code.Missing, `cell \`${name.text}\` needs \`run(input, reach) { ... }\``)
    }
    out.line(" {}\n", block.at)
}

/** `cell send-line` is the class `SendLine`, its key "<namespace>.send-line". */
const withClassName = (block: Block): Block => {
    const name = block.name
    if (name === undefined || !name.text.includes("-")) return block
    return { ...block, name: { text: pascal(name.text), at: name.at } }
}

const PRIMITIVES: Readonly<Record<string, string>> = { text: "string", int: "number", number: "number", money: "number", bool: "boolean", date: "string", datetime: "string" }

/** The TypeScript type of a field, when the written type says it plainly. */
const plainType = (context: Context, field: Field): string | undefined => {
    if (field.value === undefined) return undefined
    const parsed = treeOf(context.source, field.value)
    if (parsed === undefined) return "never"
    const { node } = parsed
    if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return undefined
    if (node.expression.text === "one_of" && node.arguments.every((each) => ts.isStringLiteral(each))) {
        return node.arguments.map((each) => JSON.stringify((each as ts.StringLiteral).text)).join(" | ")
    }
    return PRIMITIVES[node.expression.text]
}

const fieldPieces = (context: Context, owner: string, field: Field, before: Piece[][]): Piece[] => {
    const name = identifier(context, field.name)
    const options: Entry[] = []
    for (const word of field.modifiers) {
        if (word.text === "indexed" || word.text === "unique") options.push(entry(word.text, word.at, "true"))
        else context.source.report(word.at, Code.UnknownLine, `a field is \`indexed\` or \`unique\`, not \`${word.text}\``)
    }
    options.push(entry("title", field.title.start, valueOf(context, field.title)))
    const out: Piece[] = []
    if (field.relation) {
        if (field.value === undefined) {
            context.source.report(field.at, Code.Missing, "write `relation name {words} = Object`")
            return []
        }
        const target = valueOf(context, field.value)
        out.push(synth("    @NivoRelation(() => ", field.at), ...target, synth(", ", field.at), ...literal(options, field.at, 1), synth(")\n", field.at))
        out.push(synth(`    ${name}!: Id<`, field.name.at), ...valueOf(context, field.value), synth(">\n", field.name.at))
        return out
    }
    let schema: Piece[]
    let type: string | undefined
    if (field.value !== undefined) {
        schema = valueOf(context, field.value, true)
        type = plainType(context, field)
    } else {
        const choices = field.choices ?? []
        const labels: Entry[] = []
        for (const node of choices) {
            if (node.type === "assign") labels.push(entry(keyText(node.key), node.key.at, valueOf(context, node.value)))
            else misplaced(context, node, "a choice field")
        }
        if (labels.length === 0) context.source.report(field.at, Code.Missing, `choice field \`${name}\` needs one line per value: \`value = {words}\``)
        const values = labels.map((each) => JSON.stringify(each.key.replace(/^"(.*)"$/u, "$1")))
        schema = [synth(`z.enum([${values.join(", ")}])`, field.at)]
        type = values.join(" | ") || "never"
        options.push(entry("labels", field.at, literal(labels, field.at, 2)))
    }
    if (type === undefined) {
        const helper = `${owner}_${name}`
        before.push([synth(`const ${helper} = `, field.at), ...schema, synth("\n", field.at)])
        schema = [synth(helper, field.at)]
        type = `z.infer<typeof ${helper}>`
    }
    out.push(synth("    @NivoField(", field.at), ...schema, synth(", ", field.at), ...literal(options, field.at, 1), synth(")\n", field.at))
    out.push(synth(`    ${name}!: ${type}\n`, field.name.at))
    return out
}

const object = (context: Context, block: Block): void => {
    const name = requireName(context, block)
    const id = identifier(context, name)
    claim(context, name, id)
    noOf(context, block)
    const fields = block.children.filter((node): node is Field => node.type === "field")
    const rest = block.children.filter((node) => node.type !== "field")
    unique(context, rest)
    const seen = new Set<string>()
    for (const field of fields) {
        if (seen.has(field.name.text)) context.source.report(field.name.at, Code.Duplicate, `the field \`${field.name.text}\` is written twice`)
        seen.add(field.name.text)
    }
    const members = [...defaultKey(context, block, { factory: "NivoObject", key: "namespaced" }, id), ...entries(context, rest, "`object`", 0)]
    const before: Piece[][] = []
    const body = fields.map((field) => fieldPieces(context, id, field, before))
    context.out.add(...before)
    context.out.add(synth(`export class ${id} extends NivoObject(`, block.at), literal(members, block.at, 0), synth(") {\n", block.at))
    context.out.add(...body)
    context.out.line("}\n", block.at)
}

const records = (context: Context, block: Block): void => {
    const name = requireName(context, block)
    const id = identifier(context, name)
    claim(context, name, id)
    const of = requireOf(context, block, "records Name of Object {")
    unique(context, block.children)
    const members = entries(context, block.children, "`records`", 0)
    context.out.add(synth(`export class ${id} extends NivoRecords(${of}, `, block.at), literal(members, block.at, 0), synth(")", block.at))
    context.out.line(" {}\n", block.at)
}

const packageOf = (context: Context, block: Block): void => {
    const name = requireName(context, block)
    const id = identifier(context, name)
    claim(context, name, id)
    claim(context, { text: "default export", at: block.at })
    noOf(context, block)
    unique(context, block.children)
    const members = entries(context, block.children, "`package`", 0)
    context.out.add(synth(`export default class ${id} extends NivoPackage(`, block.at), literal(members, block.at, 0), synth(")", block.at))
    context.out.line(" {}\n", block.at)
}

const typeOf = (context: Context, block: Block): void => {
    const name = requireName(context, block)
    const id = identifier(context, name)
    claim(context, name, id)
    noOf(context, block)
    context.out.add(synth(`export const ${id} = `, block.at), schemaObject(context, block, 0))
    context.out.line(`\nexport type ${id} = z.infer<typeof ${id}>\n`, block.at)
}

const EXPECT = new Set(["end", "calls", "records"])

const test = (context: Context, block: Block): void => {
    const name = requireName(context, block)
    const id = identifier(context, name)
    claim(context, name, id)
    const of = requireOf(context, block, "test Name of Workflow {")
    const runs = block.children.filter((node): node is Block => node.type === "block" && node.kind.text === "run")
    const rest: Node[] = block.children.filter((node) => !runs.includes(node as Block))
    unique(context, rest)
    const runEntries = runs.map((run) => {
        const runName = run.name ?? { text: `run${run.at}`, at: run.at }
        if (run.name === undefined) context.source.report(run.at, Code.Missing, "a run needs a name: `run name {`")
        unique(context, run.children)
        const expected = run.children.filter((node) => node.type === "assign" && EXPECT.has(node.key.text))
        const members = entries(context, run.children.filter((node) => !expected.includes(node)), "`run`", 2)
        members.push(entry("expect", run.at, literal(entries(context, expected, "`run`", 3), run.at, 3)))
        return entry(keyText(runName), runName.at, literal(members, run.at, 2))
    })
    const members = [entry("of", block.of?.at ?? block.at, of), ...entries(context, rest, "`test`", 0), entry("runs", block.at, literal(runEntries, block.at, 1))]
    context.out.add(synth(`export class ${id} extends FlowTest(`, block.at), literal(members, block.at, 0), synth(")", block.at))
    context.out.line(" {}\n", block.at)
}

const SPECIAL: Readonly<Record<string, (context: Context, block: Block) => void>> = {
    object,
    records,
    package: packageOf,
    type: typeOf,
    test,
}

/** Writes one block that is not a workflow. */
export const declaration = (context: Context, block: Block): void => {
    const special = SPECIAL[block.kind.text]
    if (special !== undefined) return special(context, block)
    const kind = KINDS.get(block.kind.text)
    if (kind === undefined) {
        const known = [...KINDS.keys(), ...Object.keys(SPECIAL), "workflow"].sort().join(", ")
        context.source.report(block.kind.at, Code.UnknownKind, `there is no block \`${block.kind.text}\`; there are: ${known}`)
        return
    }
    general(context, withClassName(block), kind)
}
