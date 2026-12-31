// Faults on save. The compiler's own `check` finds them; this file only places them.
const { execFile } = require("node:child_process")
const path = require("node:path")
const vscode = require("vscode")
const { compilerEntry, packageFolder } = require("./locate.js")

const activate = (context) => {
    const faults = vscode.languages.createDiagnosticCollection("nivo")
    const output = vscode.window.createOutputChannel("NIVO")
    const shown = new Map() // folder -> files with faults
    const running = new Map() // folder -> whether to run again afterwards
    let toldNoCompiler = false

    const place = (folder, found) => {
        for (const file of shown.get(folder) ?? []) faults.delete(vscode.Uri.file(file))
        const byFile = new Map()
        for (const each of found) {
            const file = path.resolve(folder, each.file)
            const line = Math.max(each.line - 1, 0)
            const column = Math.max(each.column - 1, 0)
            const fault = new vscode.Diagnostic(new vscode.Range(line, column, line, Number.MAX_SAFE_INTEGER), each.message, vscode.DiagnosticSeverity.Error)
            fault.code = each.code
            fault.source = "nivo"
            byFile.set(file, [...(byFile.get(file) ?? []), fault])
        }
        for (const [file, list] of byFile) faults.set(vscode.Uri.file(file), list)
        shown.set(folder, [...byFile.keys()])
    }

    const checkFile = (file) => {
        if (!vscode.workspace.isTrusted) return
        const setting = vscode.workspace.getConfiguration("nivo").get("compilerPath")
        const entry = compilerEntry(file, setting, context.extensionPath)
        if (!entry) {
            if (!toldNoCompiler) vscode.window.showWarningMessage("NIVO: the compiler was not found. Build it, or set nivo.compilerPath.")
            toldNoCompiler = true
            return
        }
        const folder = packageFolder(file)
        if (running.has(folder)) return running.set(folder, true)
        running.set(folder, false)
        const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
        execFile(process.execPath, [path.join(context.extensionPath, "run-check.mjs"), entry, folder], { env, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
            const again = running.get(folder)
            running.delete(folder)
            if (error) output.appendLine(`check of ${folder} failed: ${stderr || error.message}`)
            else place(folder, JSON.parse(stdout))
            if (again) checkFile(file)
        })
    }

    const checkDocument = (document) => {
        if (document.uri.scheme === "file" && /\.(nivo|ts)$/.test(document.fileName) && (document.languageId === "nivo" || shown.has(packageFolder(document.fileName)))) checkFile(document.fileName)
    }

    context.subscriptions.push(faults, output, vscode.workspace.onDidSaveTextDocument(checkDocument), vscode.workspace.onDidOpenTextDocument(checkDocument))
    vscode.workspace.textDocuments.forEach(checkDocument)
}

module.exports = { activate, deactivate: () => {} }
