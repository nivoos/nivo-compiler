/** A source map (version 3) from the generated TypeScript back to the `.nivo` file. */
import type { Segment } from "./rope.js"
import type { Source } from "./source.js"

export interface SourceMap {
    readonly version: 3
    readonly file: string
    readonly sources: string[]
    readonly sourcesContent: string[]
    readonly names: string[]
    readonly mappings: string
}

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

export const vlq = (value: number): string => {
    let rest = value < 0 ? (-value << 1) | 1 : value << 1
    let out = ""
    do {
        let digit = rest & 31
        rest >>>= 5
        if (rest > 0) digit |= 32
        out += DIGITS.charAt(digit)
    } while (rest > 0)
    return out
}

export const sourceMapOf = (source: Source, segments: ReadonlyArray<Segment>, shift: number, file: string): SourceMap => {
    // Generated columns restart at each line; the source line and column are written as differences from the segment before.
    const lines: string[][] = Array.from({ length: shift + 1 }, () => [])
    let column = 0
    let lastColumn = 0
    let lastLine = 0
    let lastSourceColumn = 0
    const mark = (offset: number): void => {
        const at = source.position(offset)
        const line = lines[lines.length - 1]!
        const before = line.length === 0 ? 0 : lastColumn
        line.push(vlq(column - before) + vlq(0) + vlq(at.line - 1 - lastLine) + vlq(at.column - 1 - lastSourceColumn))
        lastColumn = column
        lastLine = at.line - 1
        lastSourceColumn = at.column - 1
    }
    for (const segment of segments) {
        let wanted = true
        for (let index = 0; index < segment.text.length; index += 1) {
            const char = segment.text[index]!
            if (char === "\n") {
                lines.push([])
                column = 0
                wanted = true
                continue
            }
            // A mark at the start of each piece and line, and at each word of copied text, so columns come out exact.
            const word = segment.copy && /[\w$]/u.test(char) && !/[\w$]/u.test(segment.text[index - 1] ?? "")
            if (wanted || word) mark(segment.copy ? segment.at + index : segment.at)
            wanted = false
            column += 1
        }
    }
    return {
        version: 3,
        file,
        sources: [source.file],
        sourcesContent: [source.text],
        names: [],
        mappings: lines.map((line) => line.join(",")).join(";"),
    }
}
