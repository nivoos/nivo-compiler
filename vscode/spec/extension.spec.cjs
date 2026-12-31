// What can be tried without VS Code: finding the compiler and the package folder, the fault run, and the snippets.
const assert = require("node:assert")
const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const test = require("node:test")
const { compilerEntry, packageFolder } = require("../locate.js")

const root = path.join(__dirname, "..")
const entry = compilerEntry(path.join(root, "x.nivo"), "", root)
const skip = entry ? false : "the compiler is not built: npm run build in the folder above"
const folderWith = (files) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nivo-ext-"))
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), text)
    return folder
}
const check = (folder) => JSON.parse(execFileSync(process.execPath, [path.join(root, "run-check.mjs"), entry, folder], { encoding: "utf8" }))

test("the package folder is the one with package.nivo", () => {
    const folder = folderWith({ "package.nivo": "", "a.nivo": "" })
    assert.strictEqual(packageFolder(path.join(folder, "a.nivo")), folder)
})

test("a fault is told in its file, at its line", { skip }, () => {
    const folder = folderWith({ "a.nivo": "namespace a\n\nthis is not nivo\n" })
    const found = check(folder)
    assert.strictEqual(found[0].file, "a.nivo")
    assert.strictEqual(found[0].line, 3)
})

test("no snippet has a fault of form", { skip }, async () => {
    const { compile } = await import(require("node:url").pathToFileURL(entry).href)
    const snippets = JSON.parse(fs.readFileSync(path.join(root, "snippets/nivo.json"), "utf8"))
    const inWorkflow = ["step", "if", "switch", "ask", "after", "loop", "wait"]
    for (const [name, snippet] of Object.entries(snippets)) {
        let text = snippet.body.join("\n").replace(/\\\}/g, "\u0001")
        const given = new Map()
        text = text.replace(/\$\{(\d+):([^{}]*)\}/g, (_, at, word) => (given.set(at, word), word))
        text = text.replace(/\$\{(\d+)\}|\$(\d+)/g, (_, a, b) => given.get(a ?? b) ?? "").replace(/\u0001/g, "}")
        if (inWorkflow.includes(name)) text = `workflow holder {\n    version = 1\n${text.replace(/^/gm, "    ")}\n}`
        const { diagnostics } = compile(text, `${name}.nivo`)
        // roads and state keys that the snippet leaves to the writer are not faults of form
        const form = diagnostics.filter((each) => /^NV(1|20[12479])/.test(each.code) && !/needs `(start|state)/.test(each.message))
        assert.deepStrictEqual(form, [], name)
    }
})
