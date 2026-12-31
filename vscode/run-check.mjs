// Runs the compiler's own `check` in a process of its own and prints its faults as JSON. Arguments: compiler entry, folder.
import { pathToFileURL } from "node:url"

const [entry, folder] = process.argv.slice(2)
const { check } = await import(pathToFileURL(entry).href)
const result = check(folder)
process.stdout.write(JSON.stringify(result.diagnostics ?? result))
