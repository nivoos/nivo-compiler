# The .nivo language: grammar on one page

## Lines
- One statement or member per line. A block opens with `{` at the END of its head line and closes with `}` on its own line.
  A block on one line holds ONE member: `input { text = text(600) }`, `on event X {}`. Indent members by 4 spaces.
- Comments: a whole line starting with `#`, or TypeScript `//` and `/* */`.
- Left of `=` is NIVO, right of `=` is ONE TypeScript expression (it may run over several lines), plus spans: `5s` `30m` `12h` `2d`.
- A text people read is an object by language: `{ vi: "…", en: "…" }` (any languages).
- Code member (any block): `name(a, b) {` … TypeScript statements … `}`  (closing `}` at the indentation of `name`). Spans are NOT allowed inside code.

## Top of a file
    namespace spa                          # prefix of generated keys: "spa.<name>"
    use Request, Branch as SpaBranch from "./objects.nivo"   # .nivo or .ts or a package
    use type Lead from "./types.ts"
    import …                               # plain TypeScript import
    export const X = …  /  type T = …  /  interface …  /  const …  /  function …   # plain TypeScript, copied as is
SDK words used in expressions (secret, env, setting, views, sources, brainFile, On, Cron, Subject, Contact, Room, idOf, list, way, outcome,
nivoMoney, nivoDate, nivoDateTime, ended, mock, called, event, opens, approve, …) and `z` are imported by the compiler: do not `use` them.

## Declarations: ONE rule
    <kind> <Name> [of <Object>] {
        member = expression
        member {                 # a nested object; blocks named `input` `output` `settings` `data` `body` are SCHEMAS (see Types)
            member = expression
        }
        method(args) { code }
    }
gives `export class <Name> extends <SdkFactory>({ members }) {}`.

kinds: workspace department room policy user agent tab workbench figure button app metric number-tile figure-tile series-tile list-tile
harness journey website task route account document agent-document image pack mcp shell-tool machine virtual-machine funnel experiment
event records openai-key anthropic-key openrouter-key deepseek-key qwen-key local-embeddings
- `key` may be left out: it is the kebab form of <Name> (workspace, event, agent, document, object: "<namespace>.<that>"; workspace: "<namespace>.workspace").
- Secret and env values: `secret("NAME")`, `env("NAME")` in any expression; public ids: `export const PUBLIC_FACTS = { dev: {…}, prod: {…} }`.
- AI keys: `openai-key SpaChat { key = secret("SPA_OPENAI_KEY") }`, then `workspace W { ai = { chat: [SpaChat] } }`.
- Lists: `export const USERS = [Manager, Desk]`.
- `records Prices of Service { by = "code"  (one member per line)  onDeploy = "create-missing"  rows = [ {…}, {…} ] }`.
- `agent A { … workbench = Desk  cardFigures = […] }`, `tab T { view = views.runs({ workflow: W }) }`, `workbench Desk { tabs = [T] }`.
- The package (one per package, default export): `package SpaPackage { package = {…}  cells = […]  workspaces = [W] … }`.

## Record table
    object Request {
        key   = "spa.request"
        title = { vi: "Yêu cầu", en: "Request" }
        field place  { vi: "Khách", en: "Who" } indexed = text(1, 200)      # modifiers: indexed, unique
        field code   { vi: "Mã", en: "Code" } unique = text(1, 20)
        field status { vi: "Trạng thái", en: "Status" } indexed {           # a choice: one line per value
            open = { vi: "Đang làm", en: "Open" }
            done = { vi: "Đã xong", en: "Done" }
        }
        relation order { vi: "Đơn", en: "Order" } = Order
    }

## Types (in fields, `type`, `state`, `input`, `output`, `settings`, `data`)
`text(max)` `text(min, max)` `text(min, max, default)` `int(min[, max[, default]])` `number(…)` `money([min[, max]])` `bool([default])`
`one_of("a", "b")` `list(T, max)` `id(Object)` , or ANY zod expression / schema name / `Schema.member` (its shape). Chains pass: `text(1, 60).optional()`.
    type CommentRead {                      # export const + type of a strict object
        kind  = one_of("question", "none")
        reply = text(600)
    }

## Cell (code used by steps)
    cell send-line {                        # class SendLine, key "<namespace>.send-line"
        title = {…}   version = 1 …         (one member per line)
        input { text = text(600) }
        output { sent = bool() }
        run(input, reach) { return { sent: true } }        # or over several lines
    }
    form-cell WritePost { … }               # a person fills it in; no run

## Workflow
    workflow book-visit {                   # class BookVisit
        version = 1  title = {…}  description = {…}  icon = "…"      (one per line)
        subject = Subject.each              # or Subject.join(Contact, { quiet: 5s })
        start = first-step                  # optional: else the first step written
        output = Answer                     # what the workflow answers: a schema; needed before an `end` may write `output`
        previousRuns = { last: 3, carry: Carried, keep: 30d }   # optional: what runs remember
        state {
            name  = text(1, 120)
            lines = list(MessageData, 200)
            held  = Held
            sent  = ended(AnswerSchema)          # how a called workflow ended (takes a schema)
        }
        <steps and ends>
    }

Roads: `next = step-name`; in if/switch: `<case> -> step-name { vi: "…", en: "…" }` (words optional). A road to a missing step is refused.
In workflow expressions `state.x` reads the state. Step names are unique in a file.

    step think {                            # runs its own code: a cell is made of it
        title = {…}
        cell = read-comment                 # the cell's name (default: the step's name)
        version = 1  icon = "…"  reads = […]  mutation = "…" …       # cell members, one per line
        input {                             # name = a state path: the type comes from `state`
            text = state.lines[0].text
            most = of(int(0), state.lines.length)        # any other expression: say its type
        }
        output = Held                       # or output { … }
        settings { max = int(100, 600, 300) }
        run(input, reach) {
            return …
        }
        into = read                         # step members: door, into, approval, next, enabledBy, at, goOnAnyway, description
        approval = { by: ["manager"], timeout: 12h, atInstall: "ask" }
        next = after-send
    }
    step note {                             # uses a cell from elsewhere
        title = {…}
        call = NoteDone { kind: "answer", of: state.id }     # or: use = NoteDone  +  input = state.draft
        next = done-end
    }
    if worth { title = {…}  when = state.read.kind === "none"   yes -> skipped {…}   no -> ticket {…} }   (one per line)
    after after-send {                      # how a step ended
        title = {…}
        of = send
        done -> note {…}
        declined -> dropped {…}
        timeout -> late {…}
        "refused:route_held" -> held {…}
    }
    switch by-intent {                      # one value of the state
        title = {…}
        value = state.read.intent
        open -> gather {…}
        otherwise -> closed
    }
    ask take {
        title = {…}
        by = ["manager"]                    # members; or by = "customer" with to, say, approval
        choice taken = { vi: "…", en: "…" }
        choice leave = { vi: "…", en: "…" }
        row { vi: "Bình luận", en: "Comment" } = state.lines[0].text
        timeout = 1h
        next = after-take
    }
    form draft { title = {…}  call = WritePost { wish: state.wish }  into = draft  timeout = 48h  next = after-draft }   (one per line)
    wait paid {
        title = {…}
        take PaymentReceived {
            only = event.code === "x"
            write(state, event) { state.amount = event.amount }
        }
        becomes Order when record.status === "paid" { }          # a record change
        timeout = 2d
        next = after-paid
    }
    loop each-line {
        title = {…}
        over = state.lines                  # with: item = current   max = 20     |  or: until = <boolean>  max = 5
        item = current
        max = 20
        body = first-of-round               # the round's last step has `next = each-line`
        next = finished
    }
    call report {                           # `parallel` is the same word: all started side by side
        title = {…}
        start sent = SendReport { text: state.name }             # state key = workflow and its door's input
        start told = TellOwner { name: state.name } if state.ok  # `if` = left out when false
        timeout = 2d
        next = finished
    }
    end done = { vi: "Xong", en: "Done" }   # reason = snake of the name
    end late { title = {…}  reason = "late"  output = { total: state.total }  carry = {…} }   (one per line; `output` needs the
                                                                   workflow's `output = Schema`)

## Doors and triggers (inside any step)
    door {
        data = RequestInput                 # the door's input: a schema name, or data { … }
        title = {…}
        whenToUse = "…"
        on event SocialCommentReceived {    # payload name in `only`/`map`: event
            only = event.verb === "add"
            map = { text: event.text }
        }
        on schedule Cron.daily("08:00") { map = { day: tick.day } }     # `tick`
        on command "report" { map = { text: command.text } }           # `command`
        on webhook "order" {                                           # `body`
            body = z.strictObject({ id: z.string() })
            once = body.id
            map = { id: body.id }
        }
        on becomes Order when record.status === "paid" { map = { id: record.id } }   # `record`
        fill(state, input) { state.lines.push(input) }                  # or:  collect = lines
    }

## Flow test
    test AnswerTest of AnswerComment {
        mocks = [mock(SendLine, { sent: true })]
        run sends {
            title = {…}
            start = opens(Ask, { place: "x" })
            answers = [approve(Send)]
            end = Replied
            calls = [called(SendLine)]
        }
    }

## What the compiler leaves to others
`nivo check` finds the faults of the language and of TypeScript. The rules a package must keep to be built (which icons and
callees exist, what a step's input or a door may hold) are checked by the SDK when the package is built.
