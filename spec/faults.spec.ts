import assert from "node:assert/strict"
import { test } from "node:test"
import { compile } from "../src/compile.js"
import { Code, formatDiagnostic } from "../src/diagnostic.js"
import { faults, workflowOf } from "./helpers.js"

const only = (text: string, expected: string): void => {
    assert.deepEqual(faults(text), [expected])
}
/** The faults of steps inside a workflow; lines are counted from the first step line. */
const stepFaults = (steps: string): string[] => {
    const whole = workflowOf(steps)
    const before = whole.slice(0, whole.indexOf(steps)).split("\n").length - 1
    return faults(whole).map((each) => each.replace(/^(\d+)/u, (line) => String(Number(line) - before)))
}
const END = '\n    end done = { en: "D" }'

test("lines nobody understands", () => {
    only("agent A {\n    what is this\n}\n", `2:5 ${Code.UnknownLine}`)
    only("}\n", `1:1 ${Code.ExtraBrace}`)
    only("agent A {\n    version = 1\n", `1:1 ${Code.UnclosedBlock}`)
    only("agent A {\n    b {\n        c = 1\n}\n", `2:5 ${Code.UnclosedBlock}`)
    only("/* open\n", `1:1 ${Code.UnclosedComment}`)
    only('agent A {\n    a = "x" y\n}\n', `2:13 ${Code.TrailingText}`)
    only("use A from B\n", `1:1 ${Code.BadUse}`)
})

test("blocks that are not there or not right", () => {
    only("robot R {\n}\n", `1:1 ${Code.UnknownKind}`)
    assert.match(compile("robot R {}\n").diagnostics[0]!.message, /there are: .*agent.*workflow/u)
    only("version = 1\n", `1:1 ${Code.Misplaced}`)
    only("agent A {\n    yes -> b\n}\n", `2:5 ${Code.Misplaced}`)
    only("agent {\n}\n", `1:1 ${Code.Missing}`)
    only("records R {\n}\n", `1:1 ${Code.Missing}`)
    only("cell c {\n}\n", `1:1 ${Code.Missing}`)
    only("agent A {\n    a = 1\n    a = 2\n}\n", `3:5 ${Code.Duplicate}`)
    only("agent A {}\nagent A {}\n", `2:7 ${Code.NameClash}`)
    only("use A from \"./a.nivo\"\nagent A {}\n", `2:7 ${Code.NameClash}`)
    only('object O {\n    field a { en: "A" } secret = text(1)\n}\n', `2:25 ${Code.UnknownLine}`)
    only("type T {\n    a = text()\n}\n", `2:9 ${Code.NeedsType}`)
    only("type T {\n    a = list(T)\n}\n", `2:9 ${Code.NeedsType}`)
})

test("a road to a step that is not there is refused with the names that are", () => {
    const steps = `    step a {
        title = { en: "A" }
        call = K {}
        next = nowhere
    }${END}`
    assert.deepEqual(stepFaults(steps), [`4:16 ${Code.UnknownRoad}`])
    assert.match(compile(workflowOf(steps)).diagnostics[0]!.message, /there is no step `nowhere`; there are: a, done/u)
    assert.deepEqual(stepFaults(`    if a {\n        title = { en: "A" }\n        when = true\n        yes -> gone\n        no -> done\n    }${END}`), [`4:16 ${Code.UnknownRoad}`])
})

test("what a step needs", () => {
    const missing = (step: string): void => {
        assert.ok(stepFaults(`${step}${END}`).some((each) => each.endsWith(Code.Missing)), step)
    }
    missing('    step a {\n        title = { en: "A" }\n        next = done\n    }')
    missing('    step a {\n        title = { en: "A" }\n        call = K {}\n    }')
    missing('    if a {\n        title = { en: "A" }\n        yes -> done\n    }')
    missing('    after a {\n        title = { en: "A" }\n    }')
    missing('    switch a {\n        title = { en: "A" }\n        x -> done\n    }')
    missing('    ask a {\n        title = { en: "A" }\n        next = done\n    }')
    missing('    loop a {\n        title = { en: "A" }\n        next = done\n    }')
    missing('    call a {\n        title = { en: "A" }\n        next = done\n    }')
    missing('    end a {\n        reason = "x"\n    }')
    missing('    step a {\n        title = { en: "A" }\n        door {}\n        call = K {}\n        next = done\n    }')
})

test("state that is not there", () => {
    const got = stepFaults(`    step a {
        title = { en: "A" }
        input {
            x = state.nope.deep
        }
        run(input) { return {} }
        into = nothing
        next = done
    }${END}`)
    assert.deepEqual(got, [`4:23 ${Code.UnknownState}`, `7:16 ${Code.UnknownState}`])
})

test("an input whose type cannot be told", () => {
    const got = stepFaults(`    step a {\n        title = { en: "A" }\n        input {\n            x = 1 + 2\n        }\n        run(input) { return {} }\n        next = done\n    }${END}`)
    assert.deepEqual(got, [`4:17 ${Code.NeedsType}`])
})

test("all the faults of a file come in one go, in order", () => {
    const got = faults(`agent A {
    what
    b = (1
    c = 2 3
}
robot R {}
cell k {
    run(input) {
        const = 1
    }
}
`)
    assert.deepEqual(
        got.map((each) => each.split(":")[0]),
        ["2", "3", "4", "6", "9"],
    )
})

test("a fault reads as file:line:column code message", () => {
    const [first] = compile("}\n", { fileName: "a.nivo" }).diagnostics
    assert.equal(formatDiagnostic(first!), "a.nivo:1:1 NV102 this `}` closes nothing")
})

test("windows line ends and a byte order mark", () => {
    assert.deepEqual(faults('\uFEFFagent A {\r\n    version = 1\r\n}\r\n'), [])
})

test("a name taken twice says by which two blocks", () => {
    const [first, ...rest] = compile('type Published {\n    a = bool()\n}\nworkflow w {\n    end published = { en: "P" }\n    step a {\n        title = { en: "A" }\n        call = K {}\n        next = published\n    }\n}\n').diagnostics
    assert.equal(rest.length, 0)
    assert.equal(first?.message, "`published` and `type Published` (line 1) both become `Published` in TypeScript: give one of them another name")
})
