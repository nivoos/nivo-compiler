/** The import lines a generated file needs: SDK names it uses and nobody declared, and `z`. */
import ts from "typescript"
import { SDK_TYPES, SDK_VALUES } from "./names.js"
import { isReference, scopes } from "./scope.js"

export const SDK_PACKAGE = "@starci/nivoos-sdk"

export const importsFor = (code: string): string => {
    const file = ts.createSourceFile("generated.ts", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const declared = scopes()
    const values = new Set<string>()
    const types = new Set<string>()
    let zod = false
    const look = (node: ts.Node): void => {
        if (ts.isIdentifier(node) && isReference(node) && !declared(node)) {
            if (node.text === "z") zod = true
            else {
                const inType = isTypeName(node)
                if (SDK_VALUES.has(node.text)) values.add(node.text)
                else if (inType && SDK_TYPES.has(node.text)) types.add(node.text)
            }
        }
        ts.forEachChild(node, look)
    }
    look(file)
    const names = [...[...values].sort(), ...[...types].sort().map((name) => `type ${name}`)]
    const lines: string[] = []
    if (names.length > 0) lines.push(`import { ${names.join(", ")} } from "${SDK_PACKAGE}"`)
    if (zod) lines.push('import { z } from "zod"')
    return lines.length === 0 ? "" : `${lines.join("\n")}\n\n`
}

const isTypeName = (node: ts.Identifier): boolean => {
    let at: ts.Node = node
    while (ts.isQualifiedName(at.parent)) at = at.parent
    return ts.isTypeReferenceNode(at.parent) || ts.isExpressionWithTypeArguments(at.parent)
}
