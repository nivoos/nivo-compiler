import { Code, type Diagnostic } from "./diagnostic.js"

export interface Position {
    readonly line: number
    readonly column: number
}

/** One `.nivo` file: its text with `\n` line ends, the places of its lines, and the faults found in it. */
export class Source {
    readonly text: string
    readonly starts: ReadonlyArray<number>
    readonly diagnostics: Diagnostic[] = []

    constructor(
        raw: string,
        readonly file: string,
    ) {
        this.text = raw.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n")
        const starts = [0]
        for (let at = this.text.indexOf("\n"); at >= 0; at = this.text.indexOf("\n", at + 1)) starts.push(at + 1)
        this.starts = starts
    }

    /** The index (from 0) of the line that holds an offset. */
    lineIndex(offset: number): number {
        let low = 0
        let high = this.starts.length - 1
        while (low < high) {
            const middle = Math.ceil((low + high) / 2)
            if ((this.starts[middle] ?? 0) <= offset) low = middle
            else high = middle - 1
        }
        return low
    }

    lineStart(index: number): number {
        return this.starts[index] ?? this.text.length
    }

    /** The offset after the last character of a line, before its line break. */
    lineEnd(index: number): number {
        const next = this.starts[index + 1]
        return next === undefined ? this.text.length : next - 1
    }

    /** The number of blanks a line starts with. */
    indentOf(index: number): number {
        const start = this.lineStart(index)
        let at = start
        while (this.text[at] === " " || this.text[at] === "\t") at += 1
        return at - start
    }

    position(offset: number): Position {
        const clamped = Math.max(0, Math.min(offset, this.text.length))
        const index = this.lineIndex(clamped)
        return { line: index + 1, column: clamped - this.lineStart(index) + 1 }
    }

    report(offset: number, code: string, message: string): void {
        const { line, column } = this.position(offset)
        if (this.diagnostics.some((each) => each.line === line && each.column === column && each.code === code)) return
        this.diagnostics.push({ file: this.file, line, column, message, code })
    }

    internal(error: unknown): void {
        // TypeScript's parser walks by recursion: brackets nested by the thousand end its stack.
        if (error instanceof RangeError && /call stack/iu.test(error.message)) {
            this.report(0, Code.TooDeep, "something here is nested too deeply to be read")
            return
        }
        this.report(0, Code.Internal, `the compiler failed on this file: ${error instanceof Error ? error.message : String(error)}`)
    }
}
