// Tokenises .nivo files with the engine and the TypeScript grammar that VS Code itself ships.
// NIVO_EXAMPLES: folder of .nivo files (default: ../../hoai-son-spa/src). VSCODE_APP: `resources/app` of a VS Code install.
const assert = require("node:assert")
const fs = require("node:fs")
const path = require("node:path")
const test = require("node:test")

const root = path.join(__dirname, "..")
const app = process.env.VSCODE_APP ?? [
    "C:/Program Files/Microsoft VS Code/resources/app",
    "/Applications/Visual Studio Code.app/Contents/Resources/app",
    "/usr/share/code/resources/app",
].find((each) => fs.existsSync(each))
const examples = process.env.NIVO_EXAMPLES ?? path.join(root, "..", "..", "hoai-son-spa", "src")
const skip = !app ? "no VS Code install: set VSCODE_APP" : !fs.existsSync(examples) ? "no examples: set NIVO_EXAMPLES" : false

const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"))

const load = async () => {
    const textmate = require(path.join(app, "node_modules/vscode-textmate"))
    const oniguruma = require(path.join(app, "node_modules/vscode-oniguruma"))
    await oniguruma.loadWASM(fs.readFileSync(path.join(app, "node_modules/vscode-oniguruma/release/onig.wasm")).buffer)
    const files = {
        "source.nivo": path.join(root, "syntaxes/nivo.tmLanguage.json"),
        "source.ts": path.join(app, "extensions/typescript-basics/syntaxes/TypeScript.tmLanguage.json"),
    }
    const registry = new textmate.Registry({
        onigLib: Promise.resolve({ createOnigScanner: (sources) => new oniguruma.OnigScanner(sources), createOnigString: (text) => new oniguruma.OnigString(text) }),
        loadGrammar: async (scope) => (files[scope] ? textmate.parseRawGrammar(fs.readFileSync(files[scope], "utf8"), files[scope]) : null),
    })
    const grammar = await registry.loadGrammar("source.nivo")
    return (text) => {
        let stack = textmate.INITIAL
        return text.split(/\r?\n/).map((line) => {
            const result = grammar.tokenizeLine(line, stack)
            stack = result.ruleStack
            return { line, depth: stack.depth, tokens: result.tokens.map((token) => ({ text: line.slice(token.startIndex, token.endIndex), scopes: token.scopes })) }
        })
    }
}

/** The lines strictly inside a code member: from its head to the `}` at the same indentation. */
const codeLines = (lines) => {
    const inside = new Set()
    lines.forEach((line, at) => {
        const head = /^(\s*)[\w-]+\([^()]*\)\s*\{\s*$/.exec(line)
        if (!head) return
        for (let next = at + 1; next < lines.length && lines[next] !== `${head[1]}}`; next += 1) inside.add(next)
    })
    return inside
}

const walk = (folder) => fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name)
    return entry.isDirectory() ? walk(full) : entry.name.endsWith(".nivo") ? [full] : []
})

const nivoScopes = (scopes) => scopes.filter((scope) => scope.endsWith(".nivo") && scope !== "source.nivo")
const typescript = "meta.embedded.block.typescript"

test("every example: run bodies are TypeScript only, and nothing leaks", { skip }, async () => {
    const tokenize = await load()
    const files = walk(examples)
    assert.ok(files.length > 0)
    let bodies = 0
    for (const file of files) {
        const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")
        const inside = codeLines(text.split("\n"))
        tokenize(text).forEach(({ line, depth, tokens }, at) => {
            const where = `${path.relative(examples, file)}:${at + 1} ${line.trim()}`
            for (const token of tokens) {
                assert.ok(!token.scopes.some((scope) => scope.startsWith("invalid")), `${where}: invalid scope on ${token.text}`)
                if (!inside.has(at) || token.text.trim() === "") continue
                assert.ok(token.scopes.includes(typescript), `${where}: ${token.text} is not TypeScript`)
                // a span is a NIVO word, and spans are not allowed in code
                assert.deepStrictEqual(nivoScopes(token.scopes), [], `${where}: NIVO scope on ${token.text}`)
            }
            if (inside.has(at)) bodies += 1
            // a NIVO line at column 0 is outside every block of code and every open value
            if (/^(namespace|use) /.test(line) || (/^[a-z-]+ [\w-]+( of [\w-]+)? \{/.test(line) && !/^(export|const|type .*=|function|interface)/.test(line))) assert.strictEqual(depth, 1, `${where}: something is still open (depth ${depth})`)
        })
        const last = tokenize(text.trimEnd() + "\n\nworkspace After {\n}").at(-1)
        assert.strictEqual(last.depth, 1, `${path.relative(examples, file)}: something is open after the end of the file`)
    }
    assert.ok(bodies > 0, "no code body was found")
})

test("block heads, roads, members and spans get their scopes", { skip: !app && "no VS Code install" }, async () => {
    const tokenize = await load()
    const lines = tokenize([
        "workflow answer {",
        "    state {",
        "        name = text(1, 40)",
        "    }",
        "    step think {",
        "        run(input, reach) {",
        "            const s = `${input.name}`",
        "            if (s === \"}\") { return { s } }",
        "        }",
        "        approval = { by: [\"staff\"], timeout: 12h }",
        "    }",
        "    after next-one {",
        "        done -> finished { vi: \"Xong\", en: \"Done\" }",
        "    }",
        "}",
    ].join("\n"))
    const scopeOf = (row, word) => lines[row].tokens.find((token) => token.text.trim() === word)?.scopes.join(" ") ?? ""
    assert.match(scopeOf(0, "workflow"), /storage\.type\.nivo/)
    assert.match(scopeOf(4, "think"), /entity\.name\.function\.step\.nivo/)
    assert.match(scopeOf(5, "run"), /entity\.name\.function\.nivo/)
    assert.match(scopeOf(6, "const"), /storage\.type\.ts/)
    assert.match(scopeOf(9, "approval"), /variable\.other\.property\.nivo/)
    assert.match(scopeOf(9, "12h"), /constant\.numeric\.duration\.nivo/)
    assert.match(scopeOf(12, "->"), /keyword\.operator\.road\.nivo/)
    assert.strictEqual(lines.at(-1).depth, 1)
})
