/** `nivo check`: TypeScript reads the generated files of a folder, which exist only in memory, and each fault is told in the `.nivo` file. */
import { existsSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import ts from "typescript"
import type { CompileResult } from "./compile.js"
import type { Diagnostic } from "./diagnostic.js"
import { clashDiagnostic, compileFile, filesUnder, GENERATED } from "./files.js"

const slashed = (path: string): string => path.split(sep).join("/")

const DEFAULTS: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2023,
    lib: ["lib.es2023.d.ts"],
    types: [],
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    isolatedModules: true,
    skipLibCheck: true,
    esModuleInterop: true,
    resolveJsonModule: true,
}

/** The `tsconfig.json` of the folder, or the nearest one above it. One from above gives its options only, not its list of files. */
const configOf = (root: string): { readonly options: ts.CompilerOptions; readonly files: ReadonlyArray<string> | undefined } => {
    for (let folder = root; ; folder = dirname(folder)) {
        const path = join(folder, "tsconfig.json")
        if (existsSync(path)) {
            const read = ts.readConfigFile(path, ts.sys.readFile)
            const parsed = ts.parseJsonConfigFileContent(read.config ?? {}, ts.sys, folder)
            return { options: parsed.options, files: folder === root ? parsed.fileNames : undefined }
        }
        if (dirname(folder) === folder) return { options: DEFAULTS, files: undefined }
    }
}

export interface CheckResult {
    readonly diagnostics: ReadonlyArray<Diagnostic>
    /** False when the `.nivo` files have faults of their own: TypeScript is not asked then. */
    readonly typed: boolean
}

const inOrder = (diagnostics: ReadonlyArray<Diagnostic>): Diagnostic[] =>
    [...diagnostics].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column)

export const check = (folder: string): CheckResult => {
    const root = statSync(folder).isFile() ? dirname(resolve(folder)) : resolve(folder)
    const diagnostics: Diagnostic[] = []
    const virtual = new Map<string, { readonly result: CompileResult; readonly shown: string }>()
    const onDisk: string[] = []
    // TypeScript writes paths with `/`, and on some systems does not care about case.
    const keyOf = (path: string): string => (ts.sys.useCaseSensitiveFileNames ? slashed(resolve(path)) : slashed(resolve(path)).toLowerCase())
    for (const path of filesUnder(root)) {
        if (!path.endsWith(".nivo")) {
            if (/(?<!\.d)\.ts$/u.test(path)) onDisk.push(path)
            continue
        }
        const shown = slashed(relative(root, path))
        const { result } = compileFile(path, shown)
        diagnostics.push(...result.diagnostics)
        const target = path.replace(/\.nivo$/u, ".ts")
        if (existsSync(target) && !(ts.sys.readFile(target) ?? "").startsWith(GENERATED)) {
            diagnostics.push(clashDiagnostic(shown, "a `.ts` file of the same name is already there: rename one of the two"))
        }
        virtual.set(keyOf(target), { result, shown })
    }
    // A block that did not read brings type faults in its own file and in every file that names it; none of them says anything.
    if (diagnostics.length > 0) return { diagnostics: inOrder(diagnostics), typed: false }
    if (virtual.size === 0) return { diagnostics, typed: true }

    const config = configOf(root)
    const options: ts.CompilerOptions = { ...config.options, noEmit: true, allowImportingTsExtensions: true, incremental: false, composite: false }
    const host = ts.createCompilerHost(options, true)
    const { fileExists, readFile, getSourceFile, directoryExists } = host
    host.fileExists = (file) => virtual.has(keyOf(file)) || fileExists.call(host, file)
    host.readFile = (file) => virtual.get(keyOf(file))?.result.code ?? readFile.call(host, file)
    host.getSourceFile = (file, language, onError, fresh) => {
        const made = virtual.get(keyOf(file))
        return made === undefined ? getSourceFile.call(host, file, language, onError, fresh) : ts.createSourceFile(file, made.result.code, language, true)
    }
    if (directoryExists !== undefined) host.directoryExists = (path) => directoryExists.call(host, path)
    const roots = new Set<string>()
    for (const path of [...(config.files ?? onDisk), ...virtualPaths(root)]) roots.add(slashed(path))
    const program = ts.createProgram([...roots], options, host)

    for (const each of ts.getPreEmitDiagnostics(program)) {
        const message = ts.flattenDiagnosticMessageText(each.messageText, "\n  ")
        const code = `TS${each.code}`
        if (each.file === undefined || each.start === undefined) {
            diagnostics.push({ file: slashed(relative(root, join(root, "tsconfig.json"))), line: 1, column: 1, message, code })
            continue
        }
        const made = virtual.get(keyOf(each.file.fileName))
        if (made !== undefined) {
            diagnostics.push({ file: made.shown, ...made.result.originalPositionOf(each.start), message, code })
        } else {
            const at = each.file.getLineAndCharacterOfPosition(each.start)
            diagnostics.push({ file: slashed(relative(root, each.file.fileName)), line: at.line + 1, column: at.character + 1, message, code })
        }
    }
    const seen = new Set<string>()
    const once = diagnostics.filter((each) => {
        const key = `${each.file}:${each.line}:${each.column}:${each.code}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
    })
    return { diagnostics: inOrder(once), typed: true }
}

const virtualPaths = (root: string): string[] => filesUnder(root).filter((path) => path.endsWith(".nivo")).map((path) => path.replace(/\.nivo$/u, ".ts"))
