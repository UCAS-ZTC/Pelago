// What a draft says about passwords: which codes it uses, where they go, and that no password stands in it.
import {
  PELAGO_KEPT_SECRET_REFS_IN_TEXT,
  type PelagoCompanyToolDraft
} from '../../../shared/ztc-bots/pelago-company-tool'
import { hasVaultRefToken, parseVaultRefTokens } from '../../../shared/ztc-bots/pelago-credential-vault-proxy'
import { containsOutboundSecret } from '../../pelago-direct/pelago-direct-web-url-guard'
import type { PelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import { PelagoCompanyToolError } from './pelago-company-tool-error'

type Text = { field: string; name?: string; text: string }

/** The texts of a tool server in which a code may stand. */
export function runTexts(run: Extract<PelagoCompanyToolDraft, { kind: 'tool_server' }>['run']): Text[] {
  const named = (field: string, texts: Readonly<Record<string, string>> | undefined): Text[] =>
    Object.entries(texts ?? {}).map(([name, text]) => ({ field: `${field}.${name}`, name, text }))
  return run.by === 'url'
    ? [{ field: 'run.url', text: run.url }, ...named('run.headers', run.headers)]
    : [
        ...run.args.map((text, index) => ({
          field: `run.args.${index}`,
          text,
          // `--api-key <value>`: the word before says what it is.
          ...(run.args[index - 1]?.startsWith('-') ? { name: run.args[index - 1]! } : {})
        })),
        ...named('run.env', run.env)
      ]
}

const codesIn = (text: string): string[] => text.match(PELAGO_KEPT_SECRET_REFS_IN_TEXT) ?? []

/** Every code of the draft once, with the field it stands in. */
export function codesOf(draft: PelagoCompanyToolDraft): Map<string, string> {
  const found: [string, string][] =
    draft.kind === 'tool_server'
      ? runTexts(draft.run).flatMap(({ field, text }) => codesIn(text).map((code): [string, string] => [code, field]))
      : [
          ...(draft.secretRef ? [[draft.secretRef, 'secretRef'] as [string, string]] : []),
          ...(draft.kind === 'computer' && draft.passphraseRef
            ? [[draft.passphraseRef, 'passphraseRef'] as [string, string]]
            : [])
        ]
  return new Map(found.toReversed())
}

const hostOfUrl = (url: string): string => new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, '')

/** The host a password or key is sent to; null when a program on this computer gets it, or when there is none. */
export function secretGoesTo(draft: PelagoCompanyToolDraft): string | null {
  switch (draft.kind) {
    case 'computer':
      return draft.host.toLowerCase()
    case 'web_service':
      return hostOfUrl(draft.address)
    case 'tool_server':
      return draft.run.by === 'url' &&
        runTexts(draft.run).some(({ text }) => codesIn(text).length > 0 || hasVaultRefToken(text))
        ? hostOfUrl(draft.run.url)
        : null
  }
}

const SECRET_NAME = /(?:api[-_]?key|token|secret|passw|passphrase|authorization|credential|private[-_]?key|access[-_]?key|^x-.*key$|[-_]key$|^-*key$)/i
/** Whether a header, field, flag or variable of this name holds a password or key. */
export const isSecretName = (name: string): boolean => SECRET_NAME.test(name)
const AUTH_WORD = /^(?:bearer|basic|token|apikey|key)$/i
const PLAIN_VALUE = /^(?:|true|false|\d{1,5}|https?:\/\/\S+|\$\{\w+\})$/i

/** The text without its codes: what is left must not look like a password. */
const bare = (text: string): string => {
  let rest = text.replace(PELAGO_KEPT_SECRET_REFS_IN_TEXT, '')
  for (const { raw } of parseVaultRefTokens(text)) {
    rest = rest.replace(raw, '')
  }
  return rest.trim()
}

function withoutCodedParameters(address: string): string {
  const [head = '', query] = address.split('?', 2)
  const kept = (query ?? '').split('&').filter((pair) => pair && bare(pair) === pair)
  return kept.length > 0 ? `${bare(head)}?${kept.join('&')}` : bare(head)
}

const PASTE_AGAIN =
  'holds a password or key, or something that looks like one. Put the code there that stands for it, such as k3f9a2b7. If the owner\'s text shows no code, ask them to paste it again, so that Pelago can keep the password.'

/** Throws when a text of the draft holds a password; `known` are all values the vault knows. */
export function assertNoSecretInDraft(draft: PelagoCompanyToolDraft, known: readonly string[]): void {
  const check = (field: string, text: string | undefined): void => {
    if (text && containsOutboundSecret(text, known)) {
      throw new PelagoCompanyToolError(field, PASTE_AGAIN)
    }
  }
  check('name', draft.name)
  check('howToUse', draft.howToUse)
  if (draft.kind === 'computer') {
    check('host', draft.host)
    check('user', draft.user)
    return
  }
  if (draft.kind === 'web_service') {
    check('address', withoutCodedParameters(draft.address))
    check('keyGoes', JSON.stringify(draft.keyGoes))
    return
  }
  if (draft.run.by === 'command') {
    check('run.command', draft.run.command)
  }
  for (const { field, name, text } of runTexts(draft.run)) {
    const rest = field === 'run.url' ? withoutCodedParameters(text) : bare(text)
    const isAuthWordAlone = AUTH_WORD.test(rest)
    check(field, isAuthWordAlone ? undefined : rest)
    const isInCodeOnly = isAuthWordAlone && rest !== text.trim()
    if (name && SECRET_NAME.test(name) && !isInCodeOnly && !PLAIN_VALUE.test(rest) && !rest.startsWith('-')) {
      throw new PelagoCompanyToolError(field, PASTE_AGAIN)
    }
    // `--api-key=<value>` in one piece.
    const [, flag, value] = /^(--?[\w-]+)=(.+)$/.exec(rest) ?? []
    if (flag && value && SECRET_NAME.test(flag) && !PLAIN_VALUE.test(value)) {
      throw new PelagoCompanyToolError(field, PASTE_AGAIN)
    }
  }
}

/** Looks every code up. Answers whether each came from a text that also named the host it goes to. */
export async function checkCodes(
  draft: PelagoCompanyToolDraft,
  store: PelagoCredentialVaultStore
): Promise<{ isHostKnown: boolean }> {
  const goesTo = secretGoesTo(draft)
  let isHostKnown = true
  for (const [code, field] of codesOf(draft)) {
    const kept = await store.keptSecretMeta(code).catch((error: unknown) => {
      throw new PelagoCompanyToolError(field, error instanceof Error ? error.message : 'nothing is kept under this code.')
    })
    if (draft.kind === 'computer' && field === 'secretRef' && (kept.kind === 'private_key') !== (draft.signIn === 'key')) {
      throw new PelagoCompanyToolError(
        'signIn',
        kept.kind === 'private_key'
          ? `the code ${code} stands for a private key, so this must be "key".`
          : `the code ${code} stands for a password, not a private key, so this must be "password".`
      )
    }
    isHostKnown &&= goesTo === null || kept.hosts.some((host) => hostOnly(host) === goesTo)
  }
  return { isHostKnown }
}

/** `api.example.com:8443` and `[::1]:22` without the port. */
function hostOnly(host: string): string {
  const text = host.trim().toLowerCase()
  return /^\[(.+)\](?::\d+)?$/.exec(text)?.[1] ?? (text.split(':').length === 2 ? text.split(':')[0]! : text)
}
