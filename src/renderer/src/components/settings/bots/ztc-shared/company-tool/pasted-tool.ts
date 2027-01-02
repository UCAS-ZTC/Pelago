// Reads what the owner pastes into "Add a tool". Codes made up here stand in place of the secrets, whose values stay
// in this window: only saving hands them to the vault, so nothing is left behind when the dialog is closed.
import { findSecretsInAnyLength } from '@/lib/kept-secrets/find-secrets-in-any-length'
import { secretsOf, textWithoutSecrets, type FoundSecret } from '@/lib/kept-secrets/kept-secret-mark'
import {
  PELAGO_KEPT_SECRET_REFS_IN_TEXT,
  type PelagoCompanyToolDraft
} from '../../../../../../../shared/ztc-bots/pelago-company-tool'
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
}

/** `slot` keeps the codes of what was pasted apart from those of what was typed. */
export const localCode = (slot: 0 | 9, index: number): string =>
  `k${slot}${index.toString(36).padStart(6, '0')}`

export function readPastedTool(text: string, platform: NodeJS.Platform): PastedTool {
  const found = findSecretsInAnyLength(text)
  const secrets = new Map(secretsOf(found).map((secret, index) => [localCode(0, index), secret]))
  const codeOf = new Map([...secrets].map(([code, secret]) => [secret.value, code]))
  const textWithCodes = textWithoutSecrets(found, ({ value }) => codeOf.get(value))
  const privateKeys = new Set(
    [...secrets].flatMap(([code, { kind }]) => (kind === 'private_key' ? [code] : []))
  )
  const reading = readToolConfig(textWithCodes, platform, privateKeys)
  return {
    tools: reading.is === 'tools' ? reading.tools : [],
    secrets,
    hosts: found.hosts,
    textWithCodes,
    why: reading.why ?? null,
    skipped: (reading.is === 'tools' && reading.skipped) || []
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
