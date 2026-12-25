// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup, BotGroupMessage } from '../../../shared/bots/bot-group'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'

const mocks = vi.hoisted(() => ({
  fetchDeptMemory: vi.fn(),
  saveDeptMemory: vi.fn(),
  setGroupMeta: vi.fn(),
  callBotRpc: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  openFilePath: vi.fn(),
  openInFileManager: vi.fn(),
  writeClipboardText: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: mocks.toastInfo
  }
}))
vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  fetchPelagoDepartmentMemory: (...args: unknown[]) => mocks.fetchDeptMemory(...args),
  savePelagoDepartmentMemory: (...args: unknown[]) => mocks.saveDeptMemory(...args),
  setPelagoGroupMeta: (...args: unknown[]) => mocks.setGroupMeta(...args)
}))
vi.mock('@/lib/bot-hosts', () => ({
  botHostTarget: () => ({ kind: 'local' }),
  callBotRpc: (...args: unknown[]) => mocks.callBotRpc(...args),
  useStableBotRef: <T,>(bot: T) => bot
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))
vi.mock('@/lib/bot-group-catalog', () => ({
  startBotGroupThread: vi.fn()
}))
vi.mock('./PelagoDepartmentArtifactsSection', () => ({
  PelagoDepartmentArtifactsSection: () => <div data-testid="mock-artifacts" />
}))

import { BotGroupPeerRequestLine } from '@/components/bots/BotGroupPeerRequestLine'
import { isSafeDirectOpenDeliverable } from '@/lib/safe-deliverable-file-open'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import { PELAGO_GROUP_PURPOSE_MAX_CHARS } from '../../../shared/ztc-bots/pelago-department-schema'
import { PelagoDepartmentFilesSection } from './PelagoDepartmentFilesSection'
import {
  DEPARTMENT_MEMORY_INJECTION_LIMIT,
  PelagoDepartmentMemoryTab
} from './PelagoDepartmentSecondaryTabs'

function makeGroup(): BotGroup {
  return {
    id: 'grp-strat',
    name: '战略分析部',
    hostId: 'local',
    revision: 1,
    folder: 'grp-strat',
    folderWorkspaceId: 'fw-strat',
    members: [{ botId: 'lead-1', sessionId: 'bot-group-member-lead-1' }],
    replyMode: { kind: 'bot', botId: 'lead-1' },
    createdAt: 1
  } as unknown as BotGroup
}

function makeDept(): PelagoDepartmentRecord {
  return {
    deptId: 'dept-strat',
    name: '战略分析部',
    kind: 'division',
    kindLabel: null,
    parentDeptId: null,
    headBotId: 'lead-1',
    linkedGroupId: 'grp-strat',
    autoSyncChannel: true,
    charter: 'Strategic insights',
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1
  }
}

beforeEach(() => {
  mocks.fetchDeptMemory.mockReset()
  mocks.saveDeptMemory.mockReset()
  mocks.setGroupMeta.mockReset()
  mocks.callBotRpc.mockReset()
  mocks.toastSuccess.mockReset()
  mocks.toastError.mockReset()
  mocks.toastInfo.mockReset()
  mocks.openFilePath.mockReset()
  mocks.openInFileManager.mockReset()
  mocks.writeClipboardText.mockReset()
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      shell: {
        openFilePath: mocks.openFilePath,
        openInFileManager: mocks.openInFileManager
      },
      ui: {
        writeClipboardText: mocks.writeClipboardText
      }
    }
  })
})

afterEach(() => {
  cleanup()
})

describe('PelagoDepartmentMemoryTab (P1-2)', () => {
  it('loads, edits, warns on over-budget injection limit, and saves real department MEMORY.md', async () => {
    mocks.fetchDeptMemory.mockResolvedValue({
      deptId: 'dept-strat',
      text: '- Initial Q4 guideline'
    })
    mocks.saveDeptMemory.mockImplementation(async ({ deptId, text }) => ({ deptId, text }))

    render(
      <PelagoDepartmentMemoryTab
        group={makeGroup()}
        linkedDept={makeDept()}
        groupMeta={null}
        offline={false}
        onJump={vi.fn()}
      />
    )

    const textarea = (await screen.findByRole('textbox')) as HTMLTextAreaElement
    await waitFor(() => expect(textarea.value).toBe('- Initial Q4 guideline'))

    const overLimit = 'A'.repeat(DEPARTMENT_MEMORY_INJECTION_LIMIT + 50)
    fireEvent.change(textarea, { target: { value: overLimit } })
    expect(screen.getByText(/auto-injection cap/i)).toBeTruthy()

    fireEvent.change(textarea, { target: { value: '- Updated strategy rule' } })
    const saveBtn = screen.getByRole('button', { name: /Save memory/i })
    fireEvent.click(saveBtn)

    await waitFor(() =>
      expect(mocks.saveDeptMemory).toHaveBeenCalledWith(
        {
          deptId: 'dept-strat',
          text: '- Updated strategy rule',
          expectedSignature: getDiskBaselineSignature('- Initial Q4 guideline')
        },
        { kind: 'local' }
      )
    )
    expect(mocks.toastSuccess).toHaveBeenCalled()
  })

  it('edits inline channel working agreement when channel is not linked to a department', async () => {
    mocks.setGroupMeta.mockResolvedValue({ groupMeta: { groupId: 'grp-strat', purpose: 'New rule' } })
    const meta: PelagoGroupMetaRecord = {
      groupId: 'grp-strat',
      kind: 'squad',
      customKindLabel: null,
      leaderBotId: 'lead-1',
      purpose: 'Old rule',
      updatedAt: 1
    }

    render(
      <PelagoDepartmentMemoryTab
        group={makeGroup()}
        linkedDept={null}
        groupMeta={meta}
        offline={false}
        onJump={vi.fn()}
      />
    )

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement
    expect(textarea.value).toBe('Old rule')

    // Over-limit (>500 chars) MUST disable Save to stay in parity with server Zod schema (C4).
    fireEvent.change(textarea, {
      target: { value: 'X'.repeat(PELAGO_GROUP_PURPOSE_MAX_CHARS + 10) }
    })
    const saveBtn = screen.getByRole('button', { name: /Save agreement/i }) as HTMLButtonElement
    expect(saveBtn.disabled).toBe(true)

    fireEvent.change(textarea, { target: { value: 'New channel rule' } })
    expect(saveBtn.disabled).toBe(false)
    fireEvent.click(saveBtn)

    // Partial update MUST send ONLY `groupId`, `purpose`, and CAS signature so `leaderBotId` & `kind` are never clobbered (S9).
    await waitFor(() =>
      expect(mocks.setGroupMeta).toHaveBeenCalledWith(
        {
          groupId: 'grp-strat',
          purpose: 'New channel rule',
          expectedPurposeSignature: getDiskBaselineSignature('Old rule')
        },
        { kind: 'local' }
      )
    )
  })

  it('rejects ADS, UNC, trailing-dot, and active/spreadsheet extensions in isSafeDirectOpenDeliverable (S3, S8)', () => {
    expect(isSafeDirectOpenDeliverable('D:\\work\\summary.md')).toBe(true)
    expect(isSafeDirectOpenDeliverable('D:\\work\\report.txt:payload.exe')).toBe(false)
    expect(isSafeDirectOpenDeliverable('\\\\evil\\share\\report.md')).toBe(false)
    expect(isSafeDirectOpenDeliverable('D:\\work\\report.md.')).toBe(false)
    expect(isSafeDirectOpenDeliverable('D:\\work\\sheet.csv')).toBe(false)
    expect(isSafeDirectOpenDeliverable('D:\\work\\macro.xlsm')).toBe(false)
    expect(isSafeDirectOpenDeliverable('D:\\work\\page.html')).toBe(false)
  })
})

describe('PelagoDepartmentFilesSection (P1-2)', () => {
  it('loads and displays live shared workspace files and opens static documents safely', async () => {
    mocks.callBotRpc.mockResolvedValue({
      folderExists: true,
      truncated: false,
      files: [
        {
          relativePath: 'reports/q4-analysis.md',
          name: 'q4-analysis.md',
          sizeBytes: 2048,
          updatedAt: Date.UTC(2026, 11, 20, 12, 0),
          fullPath: 'D:\\mock\\warroom\\reports\\q4-analysis.md'
        },
        {
          relativePath: 'script.html',
          name: 'script.html',
          sizeBytes: 512,
          updatedAt: Date.UTC(2026, 11, 20, 11, 0),
          fullPath: 'D:\\mock\\warroom\\script.html'
        }
      ]
    })
    mocks.openFilePath.mockResolvedValue(true)
    mocks.openInFileManager.mockResolvedValue({ ok: true })

    render(<PelagoDepartmentFilesSection group={makeGroup()} offline={false} />)

    await waitFor(() =>
      expect(document.querySelector('[data-pelago-warroom-file="reports/q4-analysis.md"]')).toBeTruthy()
    )
    const mdBtn = document.querySelector(
      '[data-pelago-warroom-file="reports/q4-analysis.md"] button'
    ) as HTMLButtonElement
    fireEvent.click(mdBtn)
    await waitFor(() =>
      expect(mocks.openFilePath).toHaveBeenCalledWith(
        'D:\\mock\\warroom\\reports\\q4-analysis.md',
        'local'
      )
    )

    // Non-static active file (.html) MUST reveal in file manager instead of direct openFilePath.
    const htmlBtn = document.querySelector(
      '[data-pelago-warroom-file="script.html"] button'
    ) as HTMLButtonElement
    fireEvent.click(htmlBtn)
    await waitFor(() =>
      expect(mocks.openInFileManager).toHaveBeenCalledWith('D:\\mock\\warroom\\script.html', 'local')
    )
  })
})

describe('BotGroupPeerRequestLine (P1-2)', () => {
  const baseMessage = (overrides: Partial<BotGroupMessage>): BotGroupMessage => ({
    id: 'msg-1',
    groupId: 'grp-1',
    sequence: 2,
    author: { kind: 'bot', id: 'bot-a', name: 'Lead' },
    text: '',
    createdAt: 1,
    turns: [],
    ...overrides
  })

  it('renders synthesis line and all handoff guard notice reasons', () => {
    const { rerender } = render(
      <BotGroupPeerRequestLine
        message={baseMessage({
          synthesis: true,
          convergedFrom: ['Analyst', 'Risk'],
          turns: [
            {
              operationId: 'op-1',
              botId: 'bot-a',
              botName: 'Lead',
              avatar: null,
              agent: 'pelago-direct',
              sessionId: 'bot-group-member-bot-a'
            }
          ]
        })}
      />
    )
    expect(screen.getByText(/Lead synthesized outputs from Analyst, Risk/i)).toBeTruthy()

    rerender(
      <BotGroupPeerRequestLine
        message={baseMessage({
          handoffNotice: {
            reason: 'hop_limit',
            speakerBotId: 'bot-c',
            speakerName: 'Delta',
            targetNames: ['Epsilon'],
            maxHops: 3
          }
        })}
      />
    )
    expect(screen.getByText(/Automated relay limit reached \(3 hops\)/i)).toBeTruthy()

    rerender(
      <BotGroupPeerRequestLine
        message={baseMessage({
          handoffNotice: {
            reason: 'synthesis_locked',
            speakerBotId: 'bot-a',
            speakerName: 'Lead',
            targetNames: ['Analyst']
          }
        })}
      />
    )
    expect(screen.getByText(/Final synthesis turn locked/i)).toBeTruthy()

    rerender(
      <BotGroupPeerRequestLine
        message={baseMessage({
          handoffNotice: {
            reason: 'member_paused',
            speakerBotId: 'bot-a',
            speakerName: 'Lead',
            targetNames: ['SleepingBot']
          }
        })}
      />
    )
    expect(screen.getByText(/Employee paused/i)).toBeTruthy()

    rerender(
      <BotGroupPeerRequestLine
        message={baseMessage({
          handoffNotice: {
            reason: 'loop_blocked',
            speakerBotId: 'bot-b',
            speakerName: 'Beta',
            targetNames: ['Alpha']
          }
        })}
      />
    )
    expect(screen.getByText(/Loop guard active/i)).toBeTruthy()
  })
})
