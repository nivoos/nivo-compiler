/** The words of the language and the names of the SDK they stand for. The SDK itself is never imported. */

export interface Kind {
    readonly factory: string
    /** How a missing `key` is made from the name: with the namespace in front, or alone. */
    readonly key?: "namespaced" | "plain"
    /** Code members that are chained after the factory call, in this order. */
    readonly chain?: ReadonlyArray<string>
}

const plain = (factory: string): Kind => ({ factory, key: "plain" })
const namespaced = (factory: string): Kind => ({ factory, key: "namespaced" })
const bare = (factory: string): Kind => ({ factory })

export const KINDS: ReadonlyMap<string, Kind> = new Map<string, Kind>([
    ["workspace", namespaced("Workspace")],
    ["department", plain("Department")],
    ["room", plain("TeamRoom")],
    ["policy", plain("Policy")],
    ["user", plain("User")],
    ["agent", namespaced("Agent")],
    ["tab", plain("Tab")],
    ["workbench", bare("Workbench")],
    ["figure", plain("Figure")],
    ["button", bare("Button")],
    ["app", bare("WorkbenchApp")],
    ["metric", plain("Metric")],
    ["number-tile", plain("NumberTile")],
    ["figure-tile", plain("FigureTile")],
    ["series-tile", plain("SeriesTile")],
    ["list-tile", plain("ListTile")],
    ["harness", bare("HarnessProfile")],
    ["journey", plain("LeadJourney")],
    ["website", plain("Website")],
    ["task", plain("StarterTask")],
    ["route", bare("CapabilityRoute")],
    ["account", plain("ProviderAccount")],
    ["document", namespaced("BrainDocument")],
    ["agent-document", namespaced("BrainAgentDocument")],
    ["image", namespaced("BrainImage")],
    ["pack", bare("BrainPack")],
    ["mcp", plain("McpServer")],
    ["shell-tool", plain("ShellTool")],
    ["machine", plain("RealMachine")],
    ["virtual-machine", plain("VirtualMachine")],
    ["funnel", plain("Funnel")],
    ["experiment", plain("Experiment")],
    ["event", namespaced("EventKind")],
    ["openai-key", bare("OpenAiKey")],
    ["anthropic-key", bare("AnthropicKey")],
    ["openrouter-key", bare("OpenRouterKey")],
    ["deepseek-key", bare("DeepSeekKey")],
    ["qwen-key", bare("QwenKey")],
    ["local-embeddings", bare("LocalEmbeddings")],
    ["cell", { factory: "Cell", key: "namespaced", chain: ["run"] }],
    ["form-cell", namespaced("FormCell")],
    ["operation", { factory: "Operation", key: "namespaced", chain: ["run"] }],
    ["capability", namespaced("Capability")],
    ["trigger", { factory: "Trigger", key: "namespaced", chain: ["translate"] }],
    ["provider", { factory: "Provider", key: "namespaced", chain: ["prove", "receive"] }],
    ["account-hook", { factory: "AccountHook", key: "namespaced", chain: ["onConnected", "onDisconnected"] }],
    ["message-frame", { factory: "MessageFrame", key: "namespaced", chain: ["render"] }],
])

/** Blocks with a form of their own. */
export const SPECIAL_KINDS = ["object", "records", "package", "type", "workflow", "test"]

/** Nested blocks and members of these names hold schemas. */
export const SCHEMA_MEMBERS: ReadonlySet<string> = new Set(["input", "output", "settings", "data", "body"])

/** Value exports of the SDK that an expression or code may name without a `use`. */
export const SDK_VALUES: ReadonlySet<string> = new Set([
    ...[...KINDS.values()].map((kind) => kind.factory),
    "NivoPackage", "NivoObject", "NivoRecords", "NivoField", "NivoRelation", "NivoSequence", "WorkflowState", "FlowTest",
    "secret", "env", "atConnect", "setting", "views", "sources", "brainFile", "On", "Cron", "Subject", "Contact", "Room", "Lead",
    "RoomMessagePosted", "RoomAnswered", "RunProgressed", "WebsiteFormSent", "AnswerQuestion", "idOf", "list", "ended", "way", "outcome",
    "nivoMoney", "nivoDate", "nivoDateTime", "nivoMember", "nivoImage", "nivoDocument", "fromSetting", "frame", "workbenchActor", "humanActor",
    "mock", "refuses", "fails", "event", "opens", "approve", "decline", "choose", "fill", "wait", "called", "recorded",
])

/** Type exports of the SDK that code may name without a `use type`. */
export const SDK_TYPES: ReadonlySet<string> = new Set([
    "Callee", "ModelGenerate", "ContactMessageSend", "RoomMessagePost", "LeadTouch", "LeadOwner", "LeadUpdate", "LeadClosed", "LeadWin",
    "LeadLose", "MailPerson", "MailSend", "Id", "Text", "Duration", "CallEnd", "Member", "Who", "DataOf",
])

export const pascal = (word: string): string =>
    word
        .split(/[-_.]+/u)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join("")

export const kebab = (word: string): string =>
    word
        .replace(/([a-z0-9])([A-Z])/gu, "$1-$2")
        .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1-$2")
        .replace(/_/gu, "-")
        .toLowerCase()

export const snake = (word: string): string => kebab(word).replace(/-/gu, "_")
