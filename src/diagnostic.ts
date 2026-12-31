/** A fault of a `.nivo` file. `line` and `column` start at 1. */
export interface Diagnostic {
    readonly file: string
    readonly line: number
    readonly column: number
    readonly message: string
    readonly code: string
}

/** The codes of the faults this compiler reports. `TS<number>` codes come from TypeScript. */
export const Code = {
    UnknownLine: "NV101",
    ExtraBrace: "NV102",
    UnclosedBlock: "NV103",
    UnclosedCode: "NV104",
    UnclosedComment: "NV105",
    TrailingText: "NV106",
    BadUse: "NV107",
    UnknownKind: "NV201",
    Misplaced: "NV202",
    Missing: "NV203",
    Duplicate: "NV204",
    UnknownRoad: "NV205",
    UnknownState: "NV206",
    NeedsType: "NV207",
    NameClash: "NV208",
    TooDeep: "NV209",
    Internal: "NV900",
} as const

export const formatDiagnostic = (diagnostic: Diagnostic): string =>
    `${diagnostic.file}:${diagnostic.line}:${diagnostic.column} ${diagnostic.code} ${diagnostic.message}`
