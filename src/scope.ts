/** Which identifiers of a TypeScript tree are references, and whether something in the tree declares them. */
import ts from "typescript"

export const isReference = (node: ts.Identifier): boolean => {
    const parent: ts.Node | undefined = node.parent
    if (parent === undefined) return true
    if (ts.isPropertyAccessExpression(parent)) return parent.name !== node
    if (ts.isQualifiedName(parent)) return parent.right !== node
    if (ts.isPropertyAssignment(parent)) return parent.name !== node
    if (ts.isBindingElement(parent)) return parent.initializer === node
    if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return false
    if (ts.isExportSpecifier(parent)) return false
    if (ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent)) {
        return parent.name !== node
    }
    if (ts.isLabeledStatement(parent) || ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) return false
    if (
        ts.isVariableDeclaration(parent) ||
        ts.isParameter(parent) ||
        ts.isFunctionDeclaration(parent) ||
        ts.isFunctionExpression(parent) ||
        ts.isClassDeclaration(parent) ||
        ts.isTypeAliasDeclaration(parent) ||
        ts.isInterfaceDeclaration(parent) ||
        ts.isTypeParameterDeclaration(parent)
    ) {
        return parent.name !== node
    }
    return true
}

const bindingNames = (name: ts.BindingName, into: Set<string>): void => {
    if (ts.isIdentifier(name)) into.add(name.text)
    else for (const element of name.elements) if (ts.isBindingElement(element)) bindingNames(element.name, into)
}

const statementNames = (statements: ts.NodeArray<ts.Statement>, into: Set<string>): void => {
    for (const statement of statements) {
        if (ts.isVariableStatement(statement)) for (const each of statement.declarationList.declarations) bindingNames(each.name, into)
        else if (
            (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) &&
            statement.name !== undefined
        ) {
            into.add(statement.name.text)
        } else if (ts.isImportDeclaration(statement)) {
            const clause = statement.importClause
            if (clause?.name !== undefined) into.add(clause.name.text)
            const bindings = clause?.namedBindings
            if (bindings !== undefined && ts.isNamespaceImport(bindings)) into.add(bindings.name.text)
            else if (bindings !== undefined) for (const each of bindings.elements) into.add(each.name.text)
        }
    }
}

const declaredBy = (node: ts.Node): Set<string> => {
    const names = new Set<string>()
    if (ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node)) statementNames(node.statements, names)
    if (ts.isCaseBlock(node)) for (const clause of node.clauses) statementNames(clause.statements, names)
    if (ts.isFunctionLike(node)) for (const parameter of node.parameters) bindingNames(parameter.name, names)
    if ((ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) && node.initializer !== undefined) {
        if (ts.isVariableDeclarationList(node.initializer)) for (const each of node.initializer.declarations) bindingNames(each.name, names)
    }
    if (ts.isCatchClause(node) && node.variableDeclaration !== undefined) bindingNames(node.variableDeclaration.name, names)
    return names
}

/** Answers `isDeclared` for one tree, keeping what each scope declares. */
export const scopes = (): ((node: ts.Identifier) => boolean) => {
    const cache = new Map<ts.Node, Set<string>>()
    return (node) => {
        for (let at: ts.Node | undefined = node.parent; at !== undefined; at = at.parent) {
            let names = cache.get(at)
            if (names === undefined) cache.set(at, (names = declaredBy(at)))
            if (names.has(node.text)) return true
        }
        return false
    }
}
