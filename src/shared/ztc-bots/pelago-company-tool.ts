// A tool of the company: handed over once by the owner, then used by every employee they allow. The owner gives it
// in the dialog, or an employee fills it in from what the owner pasted and the owner says yes. Passwords and keys
// never stand here: they were kept in the vault before the text went anywhere, and `secretRef` names them.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** A server to work on over SSH, a web address called with a key, or a server of tools (MCP). */
export const PELAGO_COMPANY_TOOL_KINDS = ['computer', 'web_service', 'tool_server'] as const
export type PelagoCompanyToolKind = (typeof PELAGO_COMPANY_TOOL_KINDS)[number]

export const PELAGO_KEPT_SECRET_KINDS = ['password', 'key', 'private_key'] as const
export type PelagoKeptSecretKind = (typeof PELAGO_KEPT_SECRET_KINDS)[number]

/** A digit second, so that no word is taken for one. */
const KEPT_SECRET_REF = /^k\d[0-9a-z]{6}$/
export const PelagoKeptSecretRefSchema = lazyZodSchema(() =>
  z.string().trim().regex(KEPT_SECRET_REF, 'Use the code that stands in place of the password, such as k3f9a2b7.')
)

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/\p{Cc}/u.test(value), 'Must be one line.')

/** Free: a machine that belongs to the employees, nobody is asked. Ask: looking is free, changes ask once per matter. */
export const PELAGO_COMPUTER_USES = ['free', 'ask'] as const
export type PelagoComputerUse = (typeof PELAGO_COMPUTER_USES)[number]

const computerFields = () => ({
  host: line(253).refine((value) => /^[A-Za-z0-9_.:%-]+$/.test(value), 'Must be a host name or an IP address.'),
  port: z.number().int().min(1).max(65_535),
  user: line(64),
  signIn: z.enum(['password', 'key']),
  use: z.enum(PELAGO_COMPUTER_USES)
})

/** As it stands on a vault entry; the entry's secret is the password or the private key, the second its passphrase. */
export const PelagoComputerSchema = lazyZodSchema(() =>
  z.strictObject({
    ...computerFields(),
    /** `SHA256:...` of the server, taken at the first sign-in; another one later is refused. */
    hostKey: line(120).nullable()
  })
)
export type PelagoComputer = z.infer<typeof PelagoComputerSchema>

/** Text in which a code stands where the password or key belongs, as in "Bearer k3f9a2b7". */
const textWithCodes = () => line(2_000)

const forWhom = () =>
  z.discriminatedUnion('who', [
    z.strictObject({ who: z.literal('everyone') }),
    z.strictObject({ who: z.literal('departments'), departmentIds: z.array(line(64)).min(1).max(50) }),
    z.strictObject({ who: z.literal('employees'), employeeIds: z.array(line(64)).min(1).max(100) })
  ])
const howToUse = () => z.string().trim().max(1_000)

const common = () => ({
  /** Set to change a tool that exists. */
  id: line(64).optional(),
  name: line(80),
  /** What employees read: what it is for, how to call it, what to mind. */
  howToUse: howToUse().optional(),
  forWhom: forWhom()
})

export const PelagoCompanyToolDraftSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('computer'),
      ...common(),
      ...computerFields(),
      secretRef: PelagoKeptSecretRefSchema.optional(),
      passphraseRef: PelagoKeptSecretRefSchema.optional()
    }),
    z.strictObject({
      kind: z.literal('web_service'),
      ...common(),
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH']),
      address: z.string().trim().url().max(512),
      /** How the key travels: `Authorization: Bearer`, a header or query field of its own name, or account and password. */
      keyGoes: z.discriminatedUnion('as', [
        z.strictObject({ as: z.literal('bearer') }),
        z.strictObject({ as: z.literal('header'), name: line(64), prefix: z.string().max(48).optional() }),
        z.strictObject({ as: z.literal('query'), name: line(64) }),
        z.strictObject({ as: z.literal('basic'), account: line(160) })
      ]),
      secretRef: PelagoKeptSecretRefSchema.optional(),
      /** Calls to exactly this address never ask. */
      withoutAsking: z.boolean()
    }),
    z.strictObject({
      kind: z.literal('tool_server'),
      // Codes may stand in the address, the headers, the arguments and the environment.
      ...common(),
      run: z.discriminatedUnion('by', [
        z.strictObject({ by: z.literal('url'), url: z.string().trim().url().max(2_000), headers: z.record(line(64), textWithCodes()).optional() }),
        z.strictObject({
          by: z.literal('command'),
          command: line(1_000),
          args: z.array(z.string().max(2_000)).max(64),
          env: z.record(line(128), textWithCodes()).optional(),
          /** The folder it starts in, for a program that reads its settings there. */
          cwd: line(1_000).optional()
        })
      ])
    })
  ])
)
/** Codes in a text, also inside the sign the chat shows for them. */
export const PELAGO_KEPT_SECRET_REFS_IN_TEXT = /(?<![0-9A-Za-z])k\d[0-9a-z]{6}(?![0-9A-Za-z])/g

export type PelagoCompanyToolDraft = z.infer<typeof PelagoCompanyToolDraftSchema>

/** What came of saving it: it is kept even when the first try fails, and the words say why it failed. */
export type PelagoCompanyToolSaved = {
  id: string
  kind: PelagoCompanyToolKind
  name: string
  tried: { ok: boolean; words: string }
}

export const PELAGO_KEEP_SECRETS_METHOD = 'bots.vault.keepSecrets'
export const PELAGO_DROP_KEPT_SECRETS_METHOD = 'bots.vault.dropKeptSecrets'
export const PELAGO_COMPANY_TOOL_SAVE_METHOD = 'bots.companyTool.save'
export const PELAGO_COMPANY_TOOL_TRY_METHOD = 'bots.companyTool.try'
export const PELAGO_COMPANY_TOOL_SET_FACTS_METHOD = 'bots.companyTool.setFacts'

export const PelagoKeepSecretsParams = lazyZodSchema(() =>
  z.strictObject({
    secrets: z
      .array(z.strictObject({ kind: z.enum(PELAGO_KEPT_SECRET_KINDS), value: z.string().min(1).max(16_384) }))
      .min(1)
      .max(12),
    /** The hosts named in the same text: a draft that sends the secret elsewhere says so on the sheet. */
    hosts: z.array(line(253)).max(20)
  })
)
export type PelagoKeepSecretsResult = { refs: string[] }

export const PelagoDropKeptSecretsParams = lazyZodSchema(() =>
  z.strictObject({ refs: z.array(PelagoKeptSecretRefSchema).min(1).max(12) })
)
export const PelagoCompanyToolSaveParams = lazyZodSchema(() =>
  z.strictObject({
    draft: PelagoCompanyToolDraftSchema,
    /** The owner wants it although the same address or server is in the table already. */
    again: z.boolean().optional()
  })
)
export const PelagoCompanyToolTryParams = lazyZodSchema(() =>
  z.strictObject({ id: line(64), kind: z.enum(PELAGO_COMPANY_TOOL_KINDS) })
)

/** What employees see of a tool server, changed by itself: its address, keys and sign-in stay as they are. */
export const PelagoCompanyToolSetFactsParams = lazyZodSchema(() =>
  z.strictObject({
    id: line(64),
    title: line(80).optional(),
    forWhom: forWhom().optional(),
    /** An empty text takes it away. */
    howToUse: howToUse().optional()
  })
)
export type PelagoCompanyToolFacts = z.infer<typeof PelagoCompanyToolSetFactsParams>

/** Where a tool stands, for the owner's table. */
export const PELAGO_COMPANY_TOOL_STATES = [
  /** An employee handed it in and the owner has not answered. */
  'waiting_for_owner',
  'trying',
  /** On its way: a first start may fetch a package. It joins by itself. */
  'starting',
  /** The last try or the last use went well. */
  'works',
  'fails',
  'not_tried',
  /** Switched off by the owner. */
  'off'
] as const
export type PelagoCompanyToolState = (typeof PELAGO_COMPANY_TOOL_STATES)[number]

/** Why it fails, each with words of its own in the owner's language. */
export const PELAGO_COMPANY_TOOL_PROBLEMS = [
  'unreachable',
  'secret_refused',
  'secret_missing',
  'identity_changed',
  'timed_out',
  'does_not_start',
  /** Its address asks for a sign-in in the browser, which only the owner makes. */
  'sign_in_needed',
  /** A program on this computer that is not open. */
  'not_running',
  /** On this computer or in the private network, and the owner's switch for such addresses is off. */
  'network_blocked',
  /** The command it starts with is not on this computer. */
  'program_missing',
  /** The folder it starts in is gone or may not be used. */
  'folder_missing',
  /** An address Pelago never calls, such as one of its own ports. */
  'address_refused',
  'other'
] as const
export type PelagoCompanyToolProblem = (typeof PELAGO_COMPANY_TOOL_PROBLEMS)[number]

export type PelagoCompanyToolLimits = {
  /** AI programs it is switched off for. */
  programs: string[]
  /** It is switched off in some projects. */
  isOffInProjects: boolean
  /** Employees it is switched off for. */
  employees: string[]
}

/** One line of the table: all kinds together, whichever way they came in. Holds no secret. */
export type PelagoCompanyToolRow = {
  /** Of the tool; of the request while it waits for the owner. */
  id: string
  kind: PelagoCompanyToolKind
  name: string
  /** The address, user@host, or the command. A code or a reference stands where a key belongs. */
  where: string
  state: PelagoCompanyToolState
  problem: PelagoCompanyToolProblem | null
  /** What the last try said, as it came: a machine's system and memory, the names of the tools, an error. */
  detail: string | null
  /** When the state was last found out, by a try or by a use. */
  checkedAt: number | null
  /** `ids` and `names` in the same order. */
  forWhom: { who: 'everyone' | 'nobody' } | { who: 'departments' | 'employees'; ids: string[]; names: string[] }
  /** The employee who registered it; null: the owner, where `registered` is known. */
  addedBy: { botId: string; name: string } | null
  addedAt: number | null
  /** Unknown for what came in before it was noted down, or by another way than Pelago's own windows. */
  registered: 'known' | 'unknown'
  /** The plugin it belongs to, which alone changes it. */
  plugin: { name: string } | null
  /** What employees read; null: nothing. */
  howToUse: string | null
  /** What keeps a tool server from some of those it is for. */
  limited: PelagoCompanyToolLimits | null
  asksFirst: boolean
  lastUse: { at: number; employee: string; ok: boolean } | null
  /** Uses in the last seven days. */
  recentUses: number
  /** The open sheet, while it waits for the owner. */
  proposalId: string | null
  /** The saved tool that the open sheet changes; it stands in the table too. */
  changesToolId: string | null
}

export const PELAGO_COMPANY_TOOL_LIST_METHOD = 'bots.companyTool.list'
export const PelagoCompanyToolListParams = lazyZodSchema(() => z.strictObject({}))
/** A store that could not be read: its tools are missing from the answer. */
export type PelagoCompanyToolSource = 'vault' | 'tool_servers' | 'requests'
export type PelagoCompanyToolListResult = {
  tools: PelagoCompanyToolRow[]
  unread: PelagoCompanyToolSource[]
}
