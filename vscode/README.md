# NIVO language for VS Code

Highlighting of `.nivo` files with the TypeScript inside them, bracket and indent rules, snippets, and faults on save. The faults come from the compiler's own `check`; the extension has no parser of its own and no dependency of its own.

It is not on the marketplace.

## Install from this folder

1. Build the compiler once, in the folder above: `npm ci` and `npm run build`.
2. In VS Code open the Command Palette and run **Developer: Install Extension from Location...**, then choose this `vscode` folder.
3. Reload the window.

To try it without installing: `code --extensionDevelopmentPath=<this folder> <your package folder>`.

## Faults on save

The compiler is looked for in this order: the setting `nivo.compilerPath`, then `node_modules/@starci/nivo-compiler` of your package, then the folder above the extension. What is checked is the nearest folder with a `package.nivo`. Faults appear only in a trusted workspace, since finding them runs the compiler. A failure of the run itself is written to the output channel **NIVO**.

## Snippets

`workflow`, `step`, `if`, `switch`, `ask`, `after`, `loop`, `wait`, `object`, `agent`, `workspace`.

## Test

```bash
npm test
```

The grammar spec uses the tokeniser and the TypeScript grammar of your VS Code install (`VSCODE_APP` points at its `resources/app` when it is elsewhere) and reads the `.nivo` files named by `NIVO_EXAMPLES` (by default a `hoai-son-spa` checkout beside the compiler). It is skipped when either is missing.
