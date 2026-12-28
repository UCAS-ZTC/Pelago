import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '../../../shared/i18n/pelago-en.json'
import zh from '../../../shared/i18n/pelago-zh.json'
import zhHant from '../../../shared/i18n/pelago-zh-Hant.json'
import {
  PELAGO_APPROVAL_ASK_COPY,
  PELAGO_APPROVAL_REQUEST_KINDS
} from '../../../shared/ztc-bots/pelago-approval-request-kind'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { buildGovernanceProposalCard } from '../../im-bridge/im-bridge-prompt-cards'
import {
  getRuntimeDesktopSurface,
  setRuntimeDesktopSurface
} from '../../runtime/construction/runtime-desktop-surface'
import {
  pelagoApprovalOwnerNotice,
  withPelagoApprovalOwnerNotices
} from './pelago-approval-owner-notice'
import type { PelagoProposalLifecycleEvent } from './pelago-org-host'

const PATH = '/home/owner/.orca/bots/bot-2/bot.json'

const proposal: PelagoGovernanceProposalRecord = {
  proposalId: 'P-read-1',
  actorBotId: 'bot-7',
  actorBotName: 'Ops Lead',
  authorizedByBotId: null,
  delegationId: null,
  action: 'exec.vault_proxy',
  targetId: `secret_read:${PATH}`,
  summary: `Read sensitive credential file ${PATH}`,
  reason: 'Reading workspace credential/secret files exposes plaintext secrets.',
  payloadJson: JSON.stringify({
    kind: 'exec_approval',
    toolName: 'read_file',
    argsPreview: PATH,
    irreversible: true
  }),
  status: 'pending',
  decisionNote: null,
  decidedAt: null,
  createdAt: 1
}

afterEach(() => setRuntimeDesktopSurface(null))

describe('approval owner notice', () => {
  it('says who wants what without the path', () => {
    const notice = pelagoApprovalOwnerNotice({ kind: 'created', proposal })
    expect(notice).toMatchObject({
      id: 'pelago-approval:bot-7',
      title: 'An approval is waiting for you',
      body: 'Ops Lead wants to read a protected file',
      revealOnClick: true
    })
    expect(JSON.stringify(notice)).not.toContain('bot.json')
  })

  it('uses the app language where the desktop has one', () => {
    const translateNotification = vi.fn((key: string) => `translated:${key}`)
    setRuntimeDesktopSurface({ ...getRuntimeDesktopSurface(), translateNotification })
    expect(pelagoApprovalOwnerNotice({ kind: 'created', proposal })?.body).toBe(
      'translated:ztc.org.approvalAsk.sensitive_read'
    )
  })

  it('skips decisions and routine silent proposals', () => {
    expect(pelagoApprovalOwnerNotice({ kind: 'decided', proposal })).toBeNull()
    expect(pelagoApprovalOwnerNotice({ kind: 'created', proposal, silentImPush: true })).toBeNull()
  })

  it('sends the notice under the owner notification settings', () => {
    const listeners: ((event: PelagoProposalLifecycleEvent) => void)[] = []
    const notifications = { enabled: true }
    const dispatchOwnerNotice = vi.fn()
    withPelagoApprovalOwnerNotices(
      {
        dispatchOwnerNotice,
        requireStore: () => ({ getSettings: () => ({ notifications }) })
      } as unknown as Parameters<typeof withPelagoApprovalOwnerNotices>[0],
      {
        onProposalEvent: (listener) => {
          listeners.push(listener)
          return () => undefined
        }
      }
    )
    listeners[0]?.({ kind: 'created', proposal })
    expect(dispatchOwnerNotice).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'pelago-approval:bot-7' }),
      notifications
    )
  })
})

describe('approval wording', () => {
  it.each([
    ['en', en],
    ['zh', zh],
    ['zh-Hant', zhHant]
  ])('covers every request kind in %s', (_locale, catalog) => {
    const { approvalAsk, approvalEffect } = catalog.ztc.org
    for (const kind of PELAGO_APPROVAL_REQUEST_KINDS) {
      expect(approvalAsk[kind], kind).toContain('{{actor}}')
      expect(approvalEffect[kind], kind).toBeTruthy()
    }
  })

  it('keeps the English catalog equal to the built-in English', () => {
    expect(en.ztc.org.approvalAsk).toEqual(PELAGO_APPROVAL_ASK_COPY)
  })

  it('describes a protected read on the IM card instead of a vault proxy call', () => {
    const card = buildGovernanceProposalCard({ proposal, secrets: [], locale: 'zh' })
    expect(card.markdown).toContain(`\u60f3\u8bfb\u53d6\u53d7\u4fdd\u62a4\u7684\u6587\u4ef6 ${PATH}`)
    expect(card.markdown).not.toContain('exec.vault_proxy')
    expect(card.markdown).not.toContain('Reading workspace credential')
    const proxy = buildGovernanceProposalCard({
      proposal: { ...proposal, targetId: 'crm@api', payloadJson: '{"toolName":"vault_http"}' },
      secrets: [],
      locale: 'zh'
    })
    expect(proxy.markdown).toContain('exec.vault_proxy')
  })
})
