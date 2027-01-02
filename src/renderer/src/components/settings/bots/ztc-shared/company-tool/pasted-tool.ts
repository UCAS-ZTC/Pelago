// Reads what the owner pastes into "Add a tool". Codes made up here stand in place of the secrets, whose values stay
// in this window: only saving hands them to the vault, so nothing is left behind when the dialog is closed.
import type { Translate } from '@/i18n/use-translate'
import { findSecretsInAnyLength } from '@/lib/kept-secrets/find-secrets-in-any-length'
import {
  keptSecretMark,
  keptSecretWord,
  secretsOf,
  textWithoutSecrets,
  type FoundSecret
} from '@/lib/kept-secrets/kept-secret-mark'
import {
  PELAGO_KEPT_SECRET_REFS_IN_TEXT,
  type PelagoCompanyToolDraft
} from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import { detectForbiddenPaymentCredential } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import { KEPT_SIGN } from '../../../../../../../shared/ztc-bots/pelago-kept-sign'
import {
  readToolConfig,
  type PelagoReadTool,
  type PelagoUnreadReason
} from '../../../../../../../shared/ztc-bots/pelago-tool-reading'

export type LocalSecrets = ReadonlyMap<string, FoundSecret>

export type PastedTool = {
  tools: PelagoReadTool[]
  secrets: LocalSecrets
  hosts: string[]
  textWithCodes: string
  why: PelagoUnreadReason | null
  /** Names in the text that Pelago cannot add. */
  skipped: readonly string[]
  /** A bank card or the words of a wallet, which are kept nowhere. */
  isPayment: boolean
}

export const NO_TOOL: PastedTool = {
  tools: [],
  secrets: new Map(),
  hosts: [],
  textWithCodes: '',
  why: null,
  skipped: [],
  isPayment: false
}

/** `slot` keeps the codes of what was pasted apart from those of what was typed. */
export const localCode = (slot: 0 | 9, index: number): string =>
  `k${slot}${index.toString(36).padStart(6, '0')}`

/** The secrets of the text with their codes, after those that are known already. */
function codedSecrets(text: string, known: LocalSecrets) {
  const found = findSecretsInAnyLength(text)
  const isKnown = new Set([...known.values()].map(({ value }) => value))
  const added = secretsOf(found).filter(({ value }) => !isKnown.has(value))
  const secrets: LocalSecrets = new Map([
    ...known,
    ...added.map((secret, index) => [localCode(0, known.size + index), secret] as const)
  ])
  const codeOf = new Map([...secrets].map(([code, { value }]) => [value, code]))
  return { found, secrets, codeOf }
}

/** The text as the box shows it: a sign where each secret was. */
export function withSecretsHidden(
  text: string,
  known: LocalSecrets,
  t: Translate
): { text: string; secrets: LocalSecrets } {
  const { found, secrets, codeOf } = codedSecrets(text, known)
  return {
    text: textWithoutSecrets(found, ({ value, kind }) => {
      const code = codeOf.get(value)
      return code && keptSecretMark(keptSecretWord(kind, t), code)
    }),
    secrets
  }
}

/** Keys that say themselves which service they are for. */
const KEY_SERVICES: readonly { starts: RegExp; draft: Partial<PelagoCompanyToolDraft> }[] = [
  {
    starts: /^(?:gh[pousr]_|github_pat_)/,
    draft: { kind: 'web_service', name: 'GitHub', method: 'GET', address: 'https://api.github.com/user', keyGoes: { as: 'bearer' } }
  },
  {
    starts: /^glpat-/,
    draft: {
      kind: 'web_service', name: 'GitLab', method: 'GET', address: 'https://gitlab.com/api/v4/user',
      keyGoes: { as: 'header', name: 'PRIVATE-TOKEN' }
    }
  },
  {
    starts: /^tvly-/,
    draft: { kind: 'web_service', name: 'Tavily', method: 'POST', address: 'https://api.tavily.com/search', keyGoes: { as: 'bearer' } }
  }
]

function toolOfKey(secrets: LocalSecrets): PelagoReadTool | null {
  const [only, ...others] = secrets
  const service = only && others.length === 0 ? KEY_SERVICES.find(({ starts }) => starts.test(only[1].value)) : null
  return only && service
    ? {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each entry above is a whole web service.
        draft: { ...service.draft, forWhom: { who: 'everyone' }, withoutAsking: false, secretRef: only[0] } as PelagoCompanyToolDraft,
        missing: []
      }
    : null
}

export function readPastedTool(
  text: string,
  platform: NodeJS.Platform,
  known: LocalSecrets = new Map()
): PastedTool {
  const { found, secrets, codeOf } = codedSecrets(text, known)
  const textWithCodes = textWithoutSecrets(found, ({ value }) => codeOf.get(value)).replace(KEPT_SIGN, '$1')
  const here = new Map([...secrets].filter(([code]) => textWithCodes.includes(code)))
  const privateKeys = new Set([...here].flatMap(([code, { kind }]) => (kind === 'private_key' ? [code] : [])))
  const reading = readToolConfig(textWithCodes, platform, privateKeys)
  const byKey = reading.why?.is === 'needs_address' ? toolOfKey(here) : null
  const tools = reading.is === 'tools' ? reading.tools : byKey ? [byKey] : []
  const payment = detectForbiddenPaymentCredential({ notesNonSecret: [text, ...[...here.values()].map(({ value }) => value)].join('\n') })
  // A word such as "Visa" in the text of a real tool is none.
  const isPayment = payment.blocked && (payment.reason !== 'payment_keyword' || tools.length === 0)
  return {
    tools: isPayment ? [] : tools,
    secrets: here,
    hosts: found.hosts,
    textWithCodes,
    why: byKey ? null : (reading.why ?? null),
    skipped: (reading.is === 'tools' && reading.skipped) || [],
    isPayment
  }
}

/** The secrets a draft names, by their codes. */
export function secretsInDraft(draft: PelagoCompanyToolDraft, secrets: LocalSecrets): LocalSecrets {
  const codes = new Set(JSON.stringify(draft).match(PELAGO_KEPT_SECRET_REFS_IN_TEXT))
  return new Map([...secrets].filter(([code]) => codes.has(code)))
}

/** `text` with the vault's codes in place of the ones made up here. */
export function withKeptCodes(
  text: string,
  secrets: LocalSecrets,
  refs: ReadonlyMap<string, string>,
  show: (ref: string, secret: FoundSecret) => string = (ref) => ref
): string {
  return text.replace(PELAGO_KEPT_SECRET_REFS_IN_TEXT, (code) => {
    const secret = secrets.get(code)
    const ref = secret && refs.get(secret.value)
    return secret && ref ? show(ref, secret) : code
  })
}
