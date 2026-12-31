import assert from "node:assert/strict"
import { test } from "node:test"
import { flat, good, workflowOf } from "./helpers.js"

const END = 'end done = { en: "Done" }'
const code = (steps: string, state = ""): string => flat(workflowOf(`${steps}\n    ${END}`, state))

test("a step with code makes its cell, typed from the state", () => {
    const out = code(`
    step think {
        title = { en: "Think" }
        cell = read-it
        version = 1
        input {
            first = state.items[0].body
            all = state.items
            size = state.items.length
            chars = of(int(0), state.name.length)
            word = "x"
        }
        output { ok = bool() }
        run(input) {
            return { ok: true }
        }
        into = name
        next = done
    }`)
    assert.match(out, /export class ReadIt extends Cell\(\{ key: "spa\.read-it", title: \{ en: "Think" \}, version: 1,/)
    assert.match(out, /first: Item\.shape\.body,/)
    assert.match(out, /all: z\.array\(Item\)\.max\(10\),/)
    assert.match(out, /size: z\.number\(\)\.int\(\),/)
    assert.match(out, /chars: z\.number\(\)\.int\(\)\.min\(0\),/)
    assert.match(out, /word: z\.literal\("x"\),/)
    assert.match(out, /input: \(s\) => \(\{ first: s\.items\[0\]\.body, all: s\.items, size: s\.items\.length, chars: s\.name\.length, word: "x" as const, \}\)/)
    assert.match(out, /export class Think extends WState\.Run\(ReadIt, \{/)
    assert.match(out, /into: "name",/)
    assert.match(out, /next = Done/)
})

test("a cell named like its step takes another class name", () => {
    const out = code(`
    step think {
        title = { en: "T" }
        run(input) { return {} }
        next = done
    }`)
    assert.match(out, /export class ThinkCell extends Cell\(\{ key: "spa\.think"/)
    assert.match(out, /WState\.Run\(ThinkCell,/)
})

test("a step that uses a cell", () => {
    const out = code(`
    step note {
        title = { en: "Note" }
        call = NoteDone { kind: "answer", of: state.name }
        approval = { by: ["staff"], timeout: 12h }
        next = done
    }`)
    assert.match(out, /WState\.Run\(NoteDone, \{/)
    assert.match(out, /input: \(s\) => \(\{ kind: "answer" as const, of: s\.name \}\)/)
    assert.match(out, /approval: \{ by: \["staff"\], timeout: \{ hours: 12 \} \}/)
})

test("if, after, switch and their roads", () => {
    const out = code(`
    if big {
        title = { en: "Big?" }
        when = state.count > 2
        yes -> split { en: "Yes" }
        no -> done
    }
    after split {
        title = { en: "After" }
        of = big
        done -> pick
        "refused:held" -> done
    }
    switch pick {
        title = { en: "Pick" }
        value = state.name
        "a b" -> done { en: "A" }
        otherwise -> done
    }`)
    assert.match(out, /when: \(s\) => \(s\.count > 2\),/)
    assert.match(out, /yes = way\(Split, \{ en: "Yes" \}\) no = Done/)
    assert.match(out, /route = WState\.after\(Big, \{ done: Pick, "refused:held": Done, \}\)/)
    assert.match(out, /route = WState\.match\(\(s\) => \(s\.name\), \{ "a b": way\(Done, \{ en: "A" \}\), otherwise: Done, \}\)/)
})

test("ask, form and wait", () => {
    const out = code(`
    ask who {
        title = { en: "Who?" }
        by = ["manager"]
        choice me = { en: "Me" }
        row { en: "Name" } = state.name
        timeout = 1h
        take Paid {
            write(state, paid) { state.count = paid.amount }
            only = paid.amount > 0
        }
        next = fill
    }
    form fill {
        title = { en: "Fill" }
        call = WritePost { wish: state.name }
        into = name
        timeout = state.count > 1 ? 1h : 2h
        next = hold
    }
    wait hold {
        title = { en: "Wait" }
        becomes Visit when record.code === state.name {
            write(state, record) { state.name = record.code }
        }
        timeout = 2d
        next = done
    }`)
    assert.match(out, /WState\.Ask\(\{ title: \{ en: "Who\?" \}, by: \["manager"\], timeout: \{ hours: 1 \}, choices: \{ me: \{ en: "Me" \}, \}/)
    assert.match(out, /rows: \(s\) => \[ \{ label: \{ en: "Name" \}, value: s\.name \}, \]/)
    assert.match(out, /WState\.take\(Paid, \(state, paid\) => \{ state\.count = paid\.amount \}, \{ only: \(paid\) => \(paid\.amount > 0\) \}\)/)
    assert.match(out, /WState\.Form\(WritePost, \{/)
    assert.match(out, /timeout: \(s\) => \(s\.count > 1 \? \{ hours: 1 \} : \{ hours: 2 \}\)/)
    assert.match(out, /WState\.becomes\(Visit, \(record, s\) => \(record\.code === s\.name\), \(state, record\) => \{ state\.name = record\.code \}\)/)
})

test("loop and call", () => {
    const out = code(`
    loop each {
        title = { en: "Each" }
        over = state.items
        item = current
        max = 5
        body = one
        next = all
    }
    step one {
        title = { en: "One" }
        call = Keep { body: state.current.body }
        next = each
    }
    call all {
        title = { en: "All" }
        start name = Other { text: "hi" } if state.count > 0
        timeout = 1d
        next = again
    }
    loop again {
        title = { en: "Again" }
        until = state.count > 3
        max = 2
        body = step-back
        next = done
    }
    parallel step-back {
        title = { en: "Back" }
        start name = Other {}
        next = again
    }`)
    assert.match(out, /over: \(s\) => \(s\.items\), item: "current", max: 5,/)
    assert.match(out, /body = One next = All/)
    assert.match(out, /calls: \{ name: WState\.call\(Other, \(s\) => \(\{ text: "hi" as const \}\), \{ only: \(s\) => \(s\.count > 0\) \}\), \}/)
    assert.match(out, /until: \(s\) => \(s\.count > 3\)/)
    assert.match(out, /WState\.Call\(\{ title: \{ en: "Back" \}/)
})

test("doors and every trigger", () => {
    const out = code(`
    step open {
        title = { en: "Open" }
        door {
            title = { en: "Door" }
            data {
                body = text(9)
            }
            collect = items
            on event Came {
                only = event.body !== state.name
                map = { body: event.body }
            }
            on schedule Cron.daily("08:00") {
                map = { body: tick.day }
            }
            on command "go" {
                map = { body: command.text }
            }
            on webhook "hook" {
                body = z.strictObject({ id: z.string() })
                once = body.id
                map = { body: body.id }
            }
            on becomes Visit when record.done {
                map = { body: record.code }
            }
            on event Other {}
        }
        call = Keep { x: 1 }
        next = done
    }`)
    assert.match(out, /door: WState\.door\(z\.strictObject\(\{ body: z\.string\(\)\.max\(9\), \}\), \{/)
    assert.match(out, /fill: \(s, input\) => \{ s\.items\.push\(input\) \}/)
    assert.match(out, /On\.event\(Came, \{ only: \(event\) => \(event\.body !== s\.name\), map: \(event\) => \(\{ body: event\.body \}\), \}\)/)
    assert.match(out, /On\.schedule\(Cron\.daily\("08:00"\), \{ map: \(tick\) =>/)
    assert.match(out, /On\.command\("go", \{ map: \(command\) =>/)
    assert.match(out, /On\.webhook\("hook", \{ body: z\.strictObject\(\{ id: z\.string\(\) \}\), once: \(body\) => \(body\.id\)/)
    assert.match(out, /On\.becomes\(Visit, \(record\) => \(record\.done\), \{ map: \(record\) =>/)
    assert.match(out, /On\.event\(Other\),/)
})

test("ends, the state and the workflow class", () => {
    const out = flat(workflowOf('    step a {\n        title = { en: "A" }\n        call = K {}\n        next = done\n    }\n    end done = { en: "Done" }\n    end too-late {\n        title = { en: "Late" }\n        output = { n: state.count }\n    }'))
    assert.match(out, /class WState extends WorkflowState\(\{ state: \{ name: z\.string\(\)\.max\(100\), count: z\.number\(\)\.int\(\)\.min\(0\), items: list\(Item, \{ max: 10 \}\), current: Item, \}, \}\) \{\}/)
    assert.match(out, /reason: "done", title: \{ en: "Done" \}/)
    assert.match(out, /reason: "too_late", title: \{ en: "Late" \}, output: \(s\) => \(\{ n: s\.count \}\)/)
    assert.match(out, /export class W extends WState\.Workflow\(\{ key: "spa\.w",/)
    assert.match(out, /steps = \[A, Done, TooLate\]/)
})

test("a step is written after the steps it names", () => {
    const out = good(workflowOf(`
    step a {
        title = { en: "A" }
        call = K { x: 1 }
        next = b
    }
    step b {
        title = { en: "B" }
        call = K { x: 1 }
        next = done
    }
    end done = { en: "Done" }`)).code
    assert.ok(out.indexOf("class Done ") < out.indexOf("class B "))
    assert.ok(out.indexOf("class B ") < out.indexOf("class A "))
    assert.match(out, /start = A\n/)
})

test("a flow test", () => {
    const out = flat(`use W, Done, Ask from "./w.nivo"
test WTest of W {
    mocks = [mock(SendLine, { sent: true })]
    run sends {
        title = { en: "Sends" }
        start = opens(Ask, { place: "x" })
        answers = [approve(Ask), wait({ hours: 1 })]
        end = Done
        calls = [called(SendLine)]
    }
}
`)
    assert.match(out, /import \{ FlowTest, approve, called, mock, opens, wait \} from "@starci\/nivoos-sdk"/)
    assert.match(out, /export class WTest extends FlowTest\(\{ of: W, mocks: \[mock\(SendLine, \{ sent: true \}\)\], runs: \{ sends: \{ title:/)
    assert.match(out, /expect: \{ end: Done, calls: \[called\(SendLine\)\], \}/)
})
