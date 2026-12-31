// Where the compiler is and which folder is checked. No VS Code here, so it can be tried on its own.
const fs = require("node:fs")
const path = require("node:path")

const up = function* (from) {
    for (let folder = from; ; folder = path.dirname(folder)) {
        yield folder
        if (path.dirname(folder) === folder) return
    }
}

/** `dist/src/index.js` of a compiler folder, when it is built. */
const entryOf = (folder) => {
    const entry = path.join(folder, "dist", "src", "index.js")
    return fs.existsSync(entry) ? entry : undefined
}

/** The setting wins; else the nearest `node_modules`; else the folder this extension lies in. */
const compilerEntry = (file, setting, extensionFolder) => {
    if (setting) return entryOf(setting)
    for (const folder of up(path.dirname(file))) {
        const found = entryOf(path.join(folder, "node_modules", "@starci", "nivo-compiler"))
        if (found) return found
    }
    return entryOf(path.dirname(extensionFolder))
}

/** The folder of the package: the nearest one with `package.nivo`, else the nearest with `tsconfig.json`, else the file's. */
const packageFolder = (file) => {
    for (const marker of ["package.nivo", "tsconfig.json"]) {
        for (const folder of up(path.dirname(file))) if (fs.existsSync(path.join(folder, marker))) return folder
    }
    return path.dirname(file)
}

module.exports = { compilerEntry, packageFolder }
