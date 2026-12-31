/** Generated text that remembers, piece by piece, where in the `.nivo` file it came from. */

export interface Piece {
    readonly text: string
    /** Offset in the source. */
    readonly at: number
    /** True when `text` stands in the source exactly, starting at `at`. */
    readonly copy: boolean
}

export const synth = (text: string, at: number): Piece => ({ text, at, copy: false })

export interface Segment extends Piece {
    /** Offset in the generated text. */
    readonly start: number
}

export class Out {
    private readonly pieces: Piece[] = []

    add(...pieces: ReadonlyArray<Piece | ReadonlyArray<Piece>>): void {
        for (const piece of pieces.flat()) if (piece.text !== "") this.pieces.push(piece)
    }

    /** One synthetic line that stands for the source at `at`. */
    line(text: string, at: number): void {
        this.add(synth(`${text}\n`, at))
    }

    text(): string {
        return this.pieces.map((piece) => piece.text).join("")
    }

    segments(): Segment[] {
        let start = 0
        return this.pieces.map((piece) => {
            const segment = { ...piece, start }
            start += piece.text.length
            return segment
        })
    }
}

/** The source offset behind an offset of the generated text. */
export const originOf = (segments: ReadonlyArray<Segment>, offset: number): number => {
    let low = 0
    let high = segments.length - 1
    while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if ((segments[middle]?.start ?? 0) <= offset) low = middle
        else high = middle - 1
    }
    const segment = segments[low]
    if (segment === undefined) return 0
    return segment.copy ? segment.at + Math.min(offset - segment.start, segment.text.length) : segment.at
}
