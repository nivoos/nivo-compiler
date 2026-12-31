import assert from "node:assert/strict"
import { test } from "node:test"
import { compile } from "../src/compile.js"
import { format } from "../src/format.js"
import { fixture } from "./helpers.js"

test("indents blocks by four, lines up `=` and `->`, and keeps one blank line", () => {
    const before = `

workflow w {
  version = 1
  title = { en: "W" }



  if a {
        title = { en: "A" }
      when = true
      yes -> done { en: "Y" }
      no -> done

  }
  end done = { en: "D" }
}
`
    assert.equal(
        format(before).text,
        `workflow w {
    version = 1
    title   = { en: "W" }

    if a {
        title = { en: "A" }
        when  = true
        yes -> done { en: "Y" }
        no  -> done
    }
    end done = { en: "D" }
}
`,
    )
})

test("embedded TypeScript moves as a whole and texts keep their blanks", () => {
    const before = "cell c {\n  run(input) {\n      const a = `x\n  y`\n      if (a) {\n            return a\n      }\n  }\n  list = [\n      1,\n  ]\n}\n"
    assert.equal(
        format(before).text,
        "cell c {\n    run(input) {\n        const a = `x\n  y`\n        if (a) {\n              return a\n        }\n    }\n    list = [\n        1,\n    ]\n}\n",
    )
})

for (const name of ["flows.nivo", "declarations.nivo"]) {
    test(`${name}: formatting is stable and changes nothing the compiler reads`, () => {
        const once = format(fixture(name)).text
        assert.equal(format(once).text, once)
        const squeeze = (text: string): string => compile(text).code.replace(/\s+/gu, "")
        assert.equal(squeeze(once), squeeze(fixture(name)))
        const indented = fixture(name).replace(/^ {4}/gmu, " ")
        assert.equal(format(indented).text, format(format(indented).text).text)
    })
}
