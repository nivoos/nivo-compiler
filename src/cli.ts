/** The program `nivo`. Exit code 0: done, 1: the files have faults, 2: the command cannot be read. */
import { readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"
import { check } from "./check.js"
import { formatDiagnostic, type Diagnostic } from "./diagnostic.js"
import { build, filesUnder } from "./files.js"
import { format } from "./format.js"

export interface Streams {
    out(line: string): void
    err(line: string): void
}

export const USAGE = `nivo compile <file|folder> --out <folder>   write TypeScript and source maps
nivo check <folder>                         compile and type-check, writing nothing
nivo fmt <file|folder> [--check]            lay out .nivo files; --check only tells which would change`

const tell = (streams: Streams, diagnostics: ReadonlyArray<Diagnostic>): number => {
    for (const each of diagnostics) streams.err(formatDiagnostic(each))
    if (diagnostics.length > 0) streams.err(`${diagnostics.length} fault${diagnostics.length === 1 ? "" : "s"}`)
    return diagnostics.length === 0 ? 0 : 1
}

const usage = (streams: Streams, problem?: string): number => {
    if (problem !== undefined) streams.err(problem)
    streams.err(USAGE)
    return 2
}

const compileCommand = (args: ReadonlyArray<string>, streams: Streams): number => {
    const rest = [...args]
    const flag = rest.indexOf("--out")
    const out = flag < 0 ? undefined : rest.splice(flag, 2)[1]
    const [input, ...more] = rest
    if (input === undefined || out === undefined || more.length > 0) return usage(streams)
    const result = build(input, out)
    if (result.diagnostics.length === 0) streams.out(`${result.written.length} files written to ${out}`)
    return tell(streams, result.diagnostics)
}

const checkCommand = (args: ReadonlyArray<string>, streams: Streams): number => {
    const [folder, ...more] = args
    if (folder === undefined || more.length > 0) return usage(streams)
    const { diagnostics, typed } = check(folder)
    if (diagnostics.length === 0) streams.out("no faults")
    const code = tell(streams, diagnostics)
    if (!typed) streams.err("types are checked once these are mended")
    return code
}

const formatCommand = (args: ReadonlyArray<string>, streams: Streams): number => {
    const only = args.includes("--check")
    const [input, ...more] = args.filter((each) => each !== "--check")
    if (input === undefined || more.length > 0) return usage(streams)
    const root = statSync(input).isFile() ? dirname(resolve(input)) : resolve(input)
    const diagnostics: Diagnostic[] = []
    let changed = 0
    for (const path of filesUnder(input).filter((each) => each.endsWith(".nivo"))) {
        const shown = relative(root, path).replace(/\\/gu, "/")
        const text = readFileSync(path, "utf8")
        const result = format(text, shown)
        diagnostics.push(...result.diagnostics)
        if (result.diagnostics.length > 0 || result.text === text.replace(/\r\n/gu, "\n")) continue
        changed += 1
        streams.out(shown)
        if (!only) writeFileSync(path, result.text)
    }
    streams.out(only ? `${changed} files would change` : `${changed} files changed`)
    const code = tell(streams, diagnostics)
    return code === 0 && only && changed > 0 ? 1 : code
}

export const run = (argv: ReadonlyArray<string>, streams: Streams): number => {
    const [command, ...args] = argv
    try {
        if (command === "compile") return compileCommand(args, streams)
        if (command === "check") return checkCommand(args, streams)
        if (command === "fmt") return formatCommand(args, streams)
        if (command === "--help" || command === "help") {
            streams.out(USAGE)
            return 0
        }
        return usage(streams, command === undefined ? undefined : `there is no command \`${command}\``)
    } catch (error) {
        streams.err(error instanceof Error ? error.message : String(error))
        return 2
    }
}
