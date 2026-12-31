import type { Body, Expr } from "./ts-bridge.js"

/** A name written in the file, with its place. */
export interface Name {
    readonly text: string
    readonly at: number
}

/** `kind name of target { ... }`, or a nested object `name { ... }` when `name` is absent. */
export interface Block {
    readonly type: "block"
    readonly kind: Name
    readonly name?: Name | undefined
    readonly of?: Name | undefined
    readonly children: ReadonlyArray<Node>
    readonly at: number
}
/** `key = expression` */
export interface Assign {
    readonly type: "assign"
    readonly key: Name
    readonly value: Expr
    readonly at: number
}
/** `call = Target { ... }` and `use = Target`. */
export interface Call {
    readonly type: "call"
    readonly target: Name
    readonly args?: Expr | undefined
    readonly at: number
}
/** `name(params) { code }` */
export interface Code {
    readonly type: "code"
    readonly name: Name
    readonly params: { readonly start: number; readonly end: number }
    readonly body: Body
    readonly at: number
}
/** `case -> step { words }` */
export interface Road {
    readonly type: "road"
    readonly case: Name
    readonly to: Name
    readonly label?: Expr | undefined
    readonly at: number
}
/** `field name {title} indexed = type`, a choice field, or `relation name {title} = Object`. */
export interface Field {
    readonly type: "field"
    readonly relation: boolean
    readonly name: Name
    readonly title: Expr
    readonly modifiers: ReadonlyArray<Name>
    readonly value?: Expr | undefined
    readonly choices?: ReadonlyArray<Node> | undefined
    readonly at: number
}
/** `row {label} = expression` */
export interface Row {
    readonly type: "row"
    readonly label: Expr
    readonly value: Expr
    readonly at: number
}
/** `choice key = words`, `end name = words` */
export interface Entry {
    readonly type: "entry"
    readonly word: "choice" | "end"
    readonly name: Name
    readonly value: Expr
    readonly at: number
}
/** `start key = Workflow { input } if condition` */
export interface Start {
    readonly type: "start"
    readonly name: Name
    readonly target: Name
    readonly args: Expr
    readonly condition?: Expr | undefined
    readonly at: number
}
/** `on <source> ...`, `take Event`, `becomes Record when condition`, with their members. */
export interface Trigger {
    readonly type: "source"
    readonly word: "on" | "take" | "becomes"
    readonly source: "event" | "schedule" | "command" | "webhook" | "becomes" | "take"
    readonly subject: Expr
    readonly when?: Expr | undefined
    readonly children: ReadonlyArray<Node>
    readonly at: number
}
export type Node = Block | Assign | Call | Code | Road | Field | Row | Entry | Start | Trigger

export interface Use {
    readonly type: "use"
    readonly names: ReadonlyArray<Name & { readonly as?: Name }>
    readonly from: Name
    readonly typeOnly: boolean
    readonly at: number
}
/** A plain TypeScript statement, copied as it stands. */
export interface Statement {
    readonly type: "statement"
    readonly start: number
    readonly end: number
    readonly broken: boolean
    readonly at: number
}
export type TopNode = Use | Statement | Block

export interface Tree {
    readonly namespace?: Name | undefined
    readonly items: ReadonlyArray<TopNode>
}
