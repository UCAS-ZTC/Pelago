// A tool of the company in words an owner reads: what it is, where it stands, how it signs in.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoCompanyToolDraft,
  PelagoCompanyToolKind
} from '../../../../shared/ztc-bots/pelago-company-tool'

export type CompanyToolFact = { label: string; value: string; isCode?: boolean }

export type WebServiceDraft = Extract<PelagoCompanyToolDraft, { kind: 'web_service' }>
export type ServerDraft = Extract<PelagoCompanyToolDraft, { kind: 'computer' }>

export function companyToolKindWords(kind: PelagoCompanyToolKind, t: Translate): string {
  switch (kind) {
    case 'computer':
      return t('pelago.companyTool.kind.computer', 'Server')
    case 'web_service':
      return t('pelago.companyTool.kind.webService', 'Web service')
    case 'tool_server':
      return t('pelago.companyTool.kind.toolServer', 'Connected tool')
  }
}

export function serverAddress({ host, port }: Pick<ServerDraft, 'host' | 'port'>): string {
  const name = host.includes(':') ? `[${host}]` : host
  return port === 22 ? name : `${name}:${port}`
}

export function keyGoesWords(goes: WebServiceDraft['keyGoes'], t: Translate): string {
  switch (goes.as) {
    case 'bearer':
      return t('pelago.companyTool.keyGoes.bearer', 'Sent along as “Authorization: Bearer”')
    case 'header':
      return t('pelago.companyTool.keyGoes.header', 'Sent along as “{{name}}”', { name: goes.name })
    case 'query':
      return t('pelago.companyTool.keyGoes.query', 'In the address, as “{{name}}”', {
        name: goes.name
      })
    case 'basic':
      return t('pelago.companyTool.keyGoes.basic', 'As the password of the account “{{name}}”', {
        name: goes.account
      })
  }
}

const quoted = (word: string): string => (/[\s"]/.test(word) ? JSON.stringify(word) : word)

/** `command`: the whole command as the host will run it, when it said so. */
export function companyToolFacts(
  draft: PelagoCompanyToolDraft,
  t: Translate,
  command: string | null = null
): CompanyToolFact[] {
  const address = t('pelago.companyTool.fact.address', 'Address')
  switch (draft.kind) {
    case 'computer':
      return [
        { label: address, value: serverAddress(draft), isCode: true },
        { label: t('pelago.companyTool.fact.account', 'Account'), value: draft.user, isCode: true },
        {
          label: t('pelago.companyTool.fact.signIn', 'Signs in with'),
          value:
            draft.signIn === 'key'
              ? t('pelago.companyTool.signIn.key', 'Private key')
              : t('pelago.companyTool.signIn.password', 'Password')
        }
      ]
    case 'web_service':
      return [
        { label: address, value: `${draft.method} ${draft.address}`, isCode: true },
        { label: t('pelago.companyTool.fact.key', 'Key'), value: keyGoesWords(draft.keyGoes, t) }
      ]
    case 'tool_server': {
      const { run } = draft
      if (run.by === 'url') {
        return [{ label: address, value: run.url, isCode: true }]
      }
      const names = Object.keys(run.env ?? {})
      return [
        {
          label: t('pelago.companyTool.fact.command', 'Runs on this computer'),
          value: command ?? [run.command, ...run.args].map(quoted).join(' '),
          isCode: true
        },
        ...(names.length > 0
          ? [
              {
                label: t('pelago.companyTool.fact.settings', 'Gets'),
                value: names.join(', '),
                isCode: true
              }
            ]
          : [])
      ]
    }
  }
}
