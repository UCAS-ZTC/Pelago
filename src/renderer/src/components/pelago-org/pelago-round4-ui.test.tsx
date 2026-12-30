// @vitest-environment happy-dom
// Round 4 reproduction & regression tests for UI issues 4 & 5:
// 4) In-chat approval waiting/approved/rejected lines use boundary crossing copy across en/zh/zh-Hant,
//    with raw command tucked behind expand/hover, while legacy rows stay unchanged.
// 5) Approval sheet hides the "Employee's reason" row when no reason was given; bottom-right alert uses
//    the concrete crossing text instead of generic "wants to send or publish outside".
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { warning, dismiss, openZtcDashboardPage, navigate } = vi.hoisted(() => ({
  warning: vi.fn(),
  dismiss: vi.fn(),
  openZtcDashboardPage: vi.fn(),
  navigate: vi.fn()
}))

vi.mock('sonner', () => ({ toast: { warning, dismiss } }))
vi.mock('@/store', () => ({ useAppStore: { getState: () => ({ openZtcDashboardPage }) } }))
vi.mock('./pelago-org-rail-navigation', () => ({ requestPelagoOrgRailNavigation: navigate }))

import type { PelagoApprovalNotice } from '../../../../shared/agent-session/journal/pelago-approval-notice'
import { LOCAL_EXECUTION_HOST_ID as HOST } from '../../../../shared/execution-host/execution-host'
import pelagoEn from '../../../../shared/i18n/pelago-en.json'
import pelagoZhHant from '../../../../shared/i18n/pelago-zh-Hant.json'
import pelagoZh from '../../../../shared/i18n/pelago-zh.json'
import { foldApprovalNotices } from '../../../../shared/native-chat/transcript/notices/fold-approval-notices'
import type { NativeChatMessage, NativeChatTextBlock } from '../../../../shared/native-chat/native-chat-types'
import { NativeChatNoticeRow } from '../native-chat/messages/notices/NativeChatNoticeRow'
import { describeApprovalWaitNotice } from '../native-chat/messages/notices/pelago-approval-wait-notice-i18n'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { clearPelagoApprovalAlert, syncPelagoApprovalAlert } from './pelago-approval-alert'
import { sensitiveReadProposal } from './pelago-approval-fixture'

function makeTranslator(overlay: Record<string, unknown>) {
  const actions = (overlay as { ztc?: { org?: { actions?: Record<string, string> } } }).ztc?.org?.actions
  return (key: string, defaultValueOrOptions?: unknown, maybeVars?: Record<string, unknown>) => {
    const vars =
      typeof defaultValueOrOptions === 'object' && defaultValueOrOptions !== null
        ? (defaultValueOrOptions as Record<string, unknown>)
        : maybeVars
    const fallback = typeof defaultValueOrOptions === 'string' ? defaultValueOrOptions : key
    let cursor: unknown =
      key.startsWith('ztc.org.actions.') && actions
        ? actions[key.slice('ztc.org.actions.'.length)]
        : undefined
    if (cursor === undefined) {
      cursor = overlay
      for (const part of key.split('.')) {
        cursor =
          cursor && typeof cursor === 'object' && part in cursor
            ? (cursor as Record<string, unknown>)[part]
            : undefined
      }
    }
    const template = typeof cursor === 'string' ? cursor : fallback
    if (!vars) {
      return template
    }
    return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
      vars[name] === undefined ? '' : String(vars[name])
    )
  }
}

beforeEach(() => {
  clearPelagoApprovalAlert(HOST)
  vi.clearAllMocks()
})

afterEach(cleanup)

describe('Round 4 issue 4: in-chat approval lines use boundary crossing copy and tuck command in details', () => {
  const rawCmd = 'git -C qa-repo push origin dev'
  const rawWait = `Waiting for Founder approval (exec.shell): Run terminal command: ${rawCmd}.`
  const boundaryNotice = (state: 'waiting' | 'approved' | 'rejected'): PelagoApprovalNotice => ({
    proposalId: 'P-push-1',
    state,
    boundary: 'outward',
    boundaryTarget: 'qa-remote',
    boundaryDetail: { actionKind: 'git_push', target: 'qa-remote', branch: 'dev' }
  })

  it('formats waiting, approved, and rejected lines with boundary crossing wording in en, zh, and zh-Hant', () => {
    const enT = makeTranslator(pelagoEn as unknown as Record<string, unknown>) as never
    const zhT = makeTranslator(pelagoZh as unknown as Record<string, unknown>) as never
    const hantT = makeTranslator(pelagoZhHant as unknown as Record<string, unknown>) as never

    expect(describeApprovalWaitNotice(rawWait, zhT, boundaryNotice('waiting'))).toEqual({
      text: '等你批准：把改动推送到 qa-remote（dev 分支）',
      command: rawCmd
    })
    expect(describeApprovalWaitNotice(rawWait, zhT, boundaryNotice('approved'))).toEqual({
      text: '已批准：把改动推送到 qa-remote（dev 分支）',
      command: rawCmd
    })
    expect(describeApprovalWaitNotice(rawWait, zhT, boundaryNotice('rejected'))).toEqual({
      text: '已驳回：把改动推送到 qa-remote（dev 分支）',
      command: rawCmd
    })

    expect(describeApprovalWaitNotice(rawWait, hantT, boundaryNotice('waiting'))).toEqual({
      text: '等你批准：把改動推送到 qa-remote（dev 分支）',
      command: rawCmd
    })
    expect(describeApprovalWaitNotice(rawWait, hantT, boundaryNotice('rejected'))).toEqual({
      text: '已駁回：把改動推送到 qa-remote（dev 分支）',
      command: rawCmd
    })

    expect(describeApprovalWaitNotice(rawWait, enT, boundaryNotice('waiting'))).toEqual({
      text: 'Waiting for your approval: Push changes to qa-remote (dev)',
      command: rawCmd
    })
    expect(describeApprovalWaitNotice(rawWait, enT, boundaryNotice('approved'))).toEqual({
      text: 'Approved: Push changes to qa-remote (dev)',
      command: rawCmd
    })
    expect(describeApprovalWaitNotice(rawWait, enT, boundaryNotice('rejected'))).toEqual({
      text: 'Rejected: Push changes to qa-remote (dev)',
      command: rawCmd
    })

    // Legacy notice without boundaryDetail stays unchanged.
    expect(describeApprovalWaitNotice(rawWait, zhT, { state: 'waiting' })).toEqual({
      text: `这一步需要你批准：执行终端命令 · ${rawCmd}。`
    })
  })

  it('keeps raw command collapsed behind View command even when purpose is absent, and preserves boundary across fold', () => {
    const waitingBlock: NativeChatTextBlock = {
      type: 'text',
      tone: 'notice',
      presentation: 'turn-notice',
      text: rawWait,
      approvalNotice: boundaryNotice('waiting')
    }
    const waitingMsg: NativeChatMessage = {
      id: 'm-1',
      role: 'system',
      source: 'transcript',
      timestamp: 1,
      blocks: [waitingBlock]
    }
    const decidedMsg: NativeChatMessage = {
      id: 'm-2',
      role: 'system',
      source: 'transcript',
      timestamp: 2,
      blocks: [
        {
          type: 'text',
          tone: 'notice',
          presentation: 'turn-notice',
          text: `Approved (exec.shell): Run terminal command: ${rawCmd}.`,
          approvalNotice: boundaryNotice('approved')
        }
      ]
    }
    const folded = foldApprovalNotices([waitingMsg, decidedMsg])
    expect(folded).toHaveLength(1)
    const block = folded[0]!.blocks[0]!
    expect(block.type).toBe('text')

    render(<NativeChatNoticeRow block={block.type === 'text' ? block : waitingBlock} />)
    expect(document.body.textContent).toContain('Approved: Push changes to qa-remote (dev)')
    expect(document.body.textContent).not.toContain(rawCmd)

    fireEvent.click(screen.getByRole('button', { name: 'View command' }))
    expect(document.body.textContent).toContain(rawCmd)
  })
})

describe('Round 4 issue 5: hide empty employee reason row and use crossing copy in bottom-right alert', () => {
  const pushProposal = (purpose?: string) =>
    sensitiveReadProposal({
      proposalId: 'P-push-ui',
      actorBotName: 'Ops Lead',
      action: 'exec.shell',
      targetId: 'qa-remote',
      summary: 'Run terminal command: git -C qa-repo push origin dev',
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        action: 'exec.shell',
        toolName: 'run_shell',
        command: 'git -C qa-repo push origin dev',
        ...(purpose ? { purpose } : {}),
        irreversible: true,
        boundary: 'outward',
        boundaryTarget: 'qa-remote',
        boundaryDetail: { actionKind: 'git_push', target: 'qa-remote', branch: 'dev' },
        matterScope: 'outward',
        matterTitle: 'Ship QA fix'
      })
    })

  it('hides the entire Employee reason row in Desktop UI when no reason was given and renders it when given', () => {
    const noReason = pushProposal()
    const { container } = render(
      <PelagoApprovalRequestRow
        item={noReason}
        taskTitle="Ship QA fix"
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    const text = container.textContent ?? ''
    expect(text).not.toContain("Employee's reason")
    expect(text).not.toContain('The employee did not give a reason.')

    cleanup()

    const withReason = pushProposal('Push QA fix to dev')
    const rendered = render(
      <PelagoApprovalRequestRow
        item={withReason}
        taskTitle="Ship QA fix"
        canApproveMatter
        busyDecision={null}
        note=""
        onNoteChange={vi.fn()}
        onDecide={vi.fn()}
      />
    )
    expect(rendered.container.textContent).toContain("Employee's reason")
    expect(rendered.container.textContent).toContain('Push QA fix to dev')
  })

  it('shows concrete boundary crossing wording in bottom-right approval alert instead of generic headline', () => {
    syncPelagoApprovalAlert(HOST, [pushProposal()], [])
    const [, options] = warning.mock.lastCall as [string, { description: string }]
    expect(options.description).toContain('Push changes to qa-remote (dev)')
    expect(options.description).not.toBe('Ops Lead wants to send or publish outside')
  })
})
