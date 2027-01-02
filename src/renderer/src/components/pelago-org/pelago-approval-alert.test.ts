import { beforeEach, describe, expect, it, vi } from 'vitest'

const { warning, dismiss, openZtcDashboardPage, navigate } = vi.hoisted(() => ({
  warning: vi.fn(),
  dismiss: vi.fn(),
  openZtcDashboardPage: vi.fn(),
  navigate: vi.fn()
}))

vi.mock('sonner', () => ({ toast: { warning, dismiss } }))
vi.mock('@/store', () => ({ useAppStore: { getState: () => ({ openZtcDashboardPage }) } }))
vi.mock('./pelago-org-rail-navigation', () => ({ requestPelagoOrgRailNavigation: navigate }))

import { LOCAL_EXECUTION_HOST_ID as HOST } from '../../../../shared/execution-host/execution-host'
import pelagoEn from '../../../../shared/i18n/pelago-en.json'
import {
  clearPelagoApprovalAlert,
  clearPelagoChatWaitAlert,
  markPelagoApprovalSeen,
  syncPelagoApprovalAlert,
  syncPelagoChatWaitAlert
} from './pelago-approval-alert'
import { sensitiveReadProposal } from './pelago-approval-fixture'

type AlertOptions = {
  id: string
  description: string
  duration: number
  action: { onClick: () => void }
  onDismiss: () => void
  onAutoClose: () => void
}

function lastAlert(): { title: string; options: AlertOptions } {
  const [title, options] = warning.mock.lastCall as [string, AlertOptions]
  return { title, options }
}

beforeEach(() => {
  clearPelagoApprovalAlert(HOST)
  clearPelagoChatWaitAlert(HOST)
  vi.clearAllMocks()
})

describe('syncPelagoApprovalAlert', () => {
  it('says who wants what, and opens the approvals tab', () => {
    syncPelagoApprovalAlert(HOST, [sensitiveReadProposal()], [])
    const { title, options } = lastAlert()
    expect(title).toBe('An approval is waiting for you')
    expect(options.description).toBe('Ops Lead wants to read a protected file')
    options.action.onClick()
    expect(navigate).toHaveBeenCalledWith({ tab: 'approvals', focus: 'proposals' })
    expect(openZtcDashboardPage).toHaveBeenCalledWith('org')
  })

  it('folds several approvals into one alert led by the new one', () => {
    const first = sensitiveReadProposal()
    syncPelagoApprovalAlert(HOST, [first], [])
    const firstId = lastAlert().options.id
    syncPelagoApprovalAlert(HOST, [first], [{ askId: 'cli-1', title: 'Codex wants to run a tool' }])
    const { title, options } = lastAlert()
    expect(title).toBe('2 approvals are waiting for you')
    expect(options.description).toBe('Codex wants to run a tool')
    expect(options.id).toBe(firstId)
  })

  it('does not return after the owner closes it until something new arrives', () => {
    const first = sensitiveReadProposal()
    syncPelagoApprovalAlert(HOST, [first], [])
    lastAlert().options.onDismiss()
    syncPelagoApprovalAlert(HOST, [first], [])
    expect(warning).toHaveBeenCalledTimes(1)
    syncPelagoApprovalAlert(HOST, [first, sensitiveReadProposal({ proposalId: 'P-2' })], [])
    expect(warning).toHaveBeenCalledTimes(2)
  })

  it('goes after a while, so that it covers no input box for good, and returns only for something new', () => {
    const first = sensitiveReadProposal()
    syncPelagoApprovalAlert(HOST, [first], [])
    expect(lastAlert().options.duration).toBeLessThanOrEqual(60_000)
    lastAlert().options.onAutoClose()
    syncPelagoApprovalAlert(HOST, [first], [])
    expect(warning).toHaveBeenCalledTimes(1)
    syncPelagoApprovalAlert(HOST, [first, sensitiveReadProposal({ proposalId: 'P-2' })], [])
    expect(warning).toHaveBeenCalledTimes(2)
  })

  it('does not come up again when fewer wait: it is put right in place, or goes', () => {
    vi.useFakeTimers()
    try {
      const [a, b, c] = ['less-a', 'less-b', 'less-c'].map((proposalId, index) =>
        sensitiveReadProposal({ proposalId, createdAt: index })
      )
      syncPelagoApprovalAlert(HOST, [a!, b!, c!], [])
      expect(warning).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(20_000)
      syncPelagoApprovalAlert(HOST, [b!, c!], [])
      expect(lastAlert().title).toBe('2 approvals are waiting for you')
      expect(lastAlert().options.duration).toBe(10_000)

      // The one it spoke of was decided elsewhere.
      syncPelagoApprovalAlert(HOST, [b!], [])
      expect(dismiss).toHaveBeenCalledTimes(1)
      expect(warning).toHaveBeenCalledTimes(2)
      // A list that comes back after a gap holds nothing new.
      syncPelagoApprovalAlert(HOST, [], [])
      syncPelagoApprovalAlert(HOST, [b!, c!], [])
      expect(warning).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes away once everything is decided', () => {
    syncPelagoApprovalAlert(HOST, [sensitiveReadProposal()], [])
    syncPelagoApprovalAlert(HOST, [], [])
    expect(dismiss).toHaveBeenCalledWith(lastAlert().options.id)
  })

  it('leaves once every waiting card has been on screen, and does not cover a card already open', () => {
    const [a, b, c] = ['seen-a', 'seen-b', 'seen-c'].map((proposalId) =>
      sensitiveReadProposal({ proposalId })
    )
    syncPelagoApprovalAlert(HOST, [a!, b!], [])
    markPelagoApprovalSeen('seen-a')
    expect(dismiss).not.toHaveBeenCalled()
    markPelagoApprovalSeen('seen-b')
    expect(dismiss).toHaveBeenCalledTimes(1)

    markPelagoApprovalSeen('seen-c')
    syncPelagoApprovalAlert(HOST, [a!, b!, c!], [])
    expect(warning).toHaveBeenCalledTimes(1)

    syncPelagoApprovalAlert(HOST, [c!, sensitiveReadProposal({ proposalId: 'unseen-d' })], [])
    expect(warning).toHaveBeenCalledTimes(2)
  })

  it('shows a chat that waits for an answer next to the approvals, and opens that chat', () => {
    const open = vi.fn()
    syncPelagoApprovalAlert(HOST, [sensitiveReadProposal({ proposalId: 'with-chat' })], [])
    const approvals = lastAlert().options.id
    syncPelagoChatWaitAlert(HOST, [{ id: 'chat-1', botName: 'Writer', open }])
    const { title, options } = lastAlert()
    expect(title).toBe('An employee is waiting for you in chat')
    expect(options.description).toBe('Writer needs your answer to go on')
    expect(options.id).not.toBe(approvals)
    options.action.onClick()
    expect(open).toHaveBeenCalledTimes(1)

    syncPelagoChatWaitAlert(HOST, [])
    expect(dismiss.mock.calls).toEqual([[options.id]])
  })

  it('counts waiting chats rather than employees when one employee waits in two chats, and matches pelago-en.json', () => {
    const open = vi.fn()
    syncPelagoChatWaitAlert(HOST, [
      { id: 'chat-a', botName: 'Writer', open },
      { id: 'chat-b', botName: 'Writer', open }
    ])
    expect(lastAlert().title).toBe('2 chats are waiting for you')

    syncPelagoChatWaitAlert(HOST, [{ id: 'chat-c', botName: 'Writer', open }])
    expect(lastAlert().title).toBe('An employee is waiting for you in chat')

    expect(pelagoEn.ztc.org.approvalAlert.chatTitleMany).toBe('{{total}} chats are waiting for you')
    expect(pelagoEn.ztc.org.approvalAlert.chatTitleOne).toBe('An employee is waiting for you in chat')
  })

  it('stays quiet for routine memory digests', () => {
    syncPelagoApprovalAlert(
      HOST,
      [
        sensitiveReadProposal({
          action: 'shared_memory.edit',
          payloadJson: JSON.stringify({ source: 'combat_memory_consolidation' })
        })
      ],
      []
    )
    expect(warning).not.toHaveBeenCalled()
  })
})
