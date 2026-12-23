// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup, BotGroupMessage } from '../../../../shared/bots/bot-group'

const mocks = vi.hoisted(() => ({
  callBotRpc: vi.fn(),
  openFilePath: vi.fn(),
  openInFileManager: vi.fn(),
  writeClipboardText: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('@/lib/bot-hosts', () => ({
  callBotRpc: (...args: unknown[]) => mocks.callBotRpc(...args),
  useStableBotRef: <T,>(bot: T) => bot
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))

import { BotGroupPeerRequestLine } from './BotGroupPeerRequestLine'
import { PelagoDepartmentFilesSection } from '@/pelago-shell/PelagoDepartmentFilesSection'

function makeGroup(): BotGroup {
  return {
    id: 'grp-warroom',
    name: '产品研发作战室',
    hostId: 'local',
    revision: 1,
    folder: 'grp-warroom',
    folderWorkspaceId: 'fw-warroom',
    members: [{ botId: 'lead-1', sessionId: 'bot-group-member-lead-1' }],
    replyMode: { kind: 'bot', botId: 'lead-1' },
    createdAt: 1
  } as unknown as BotGroup
}

function makeMessage(overrides: Partial<BotGroupMessage>): BotGroupMessage {
  return {
    id: 'msg-1',
    groupId: 'grp-warroom',
    sequence: 3,
    author: { kind: 'bot', id: 'spec-1', name: '方案架构师' },
    text: '',
    createdAt: 1,
    turns: [],
    ...overrides
  }
}

beforeEach(() => {
  mocks.callBotRpc.mockReset()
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

describe('R3-2 War Room clarification UI & dual-zone files panel', () => {
  it('renders clarification wake banner with one-click Reply to clarify and clarification_limit notice', () => {
    const onReply = vi.fn()
    const { rerender } = render(
      <BotGroupPeerRequestLine
        onReply={onReply}
        message={makeMessage({
          clarificationWake: true,
          clarificationRound: 1,
          clarificationPendingBotIds: ['spec-1'],
          clarificationPendingNames: ['方案架构师'],
          turns: [
            {
              operationId: 'op-lead-2',
              botId: 'lead-1',
              botName: '技术主管',
              avatar: null,
              agent: 'pelago-direct',
              sessionId: 'bot-group-member-lead-1'
            }
          ]
        })}
      />
    )

    expect(document.querySelector('[data-group-clarification-line]')).toBeTruthy()
    expect(screen.getByText(/Needs clarification/i)).toBeTruthy()
    expect(screen.getByText(/Clarification round 1/i)).toBeTruthy()

    const replyBtn = document.querySelector('[data-group-clarification-reply="spec-1"]') as HTMLButtonElement
    expect(replyBtn).toBeTruthy()
    fireEvent.click(replyBtn)
    expect(onReply).toHaveBeenCalledWith('spec-1', undefined)

    // With clarificationSourceOpId present, passes it so owner reply stays attached to the fan-out chain.
    onReply.mockClear()
    rerender(
      <BotGroupPeerRequestLine
        onReply={onReply}
        message={makeMessage({
          clarificationWake: true,
          clarificationRound: 1,
          clarificationSourceOpId: 'op-lead-0',
          clarificationPendingBotIds: ['spec-1'],
          clarificationPendingNames: ['方案架构师'],
          turns: [
            {
              operationId: 'op-lead-2',
              botId: 'lead-1',
              botName: '技术主管',
              avatar: null,
              agent: 'pelago-direct',
              sessionId: 'bot-group-member-lead-1'
            }
          ]
        })}
      />
    )
    fireEvent.click(
      document.querySelector('[data-group-clarification-reply="spec-1"]') as HTMLButtonElement
    )
    expect(onReply).toHaveBeenCalledWith('spec-1', { clarificationSourceOpId: 'op-lead-0' })

    // Removed specialist hides dead Reply button; multiple active pending specialists show per-member buttons.
    rerender(
      <BotGroupPeerRequestLine
        onReply={onReply}
        activeMembers={[{ botId: 'spec-2' }]}
        message={makeMessage({
          clarificationWake: true,
          clarificationRound: 1,
          clarificationPendingBotIds: ['spec-1', 'spec-2'],
          clarificationPendingNames: ['方案架构师', '财务专员'],
          turns: [
            {
              operationId: 'op-lead-2',
              botId: 'lead-1',
              botName: '技术主管',
              avatar: null,
              agent: 'pelago-direct',
              sessionId: 'bot-group-member-lead-1'
            }
          ]
        })}
      />
    )
    expect(document.querySelector('[data-group-clarification-reply="spec-1"]')).toBeNull()
    expect(document.querySelector('[data-group-clarification-reply="spec-2"]')).toBeTruthy()

    rerender(
      <BotGroupPeerRequestLine
        message={makeMessage({
          handoffNotice: {
            reason: 'clarification_limit',
            speakerBotId: 'lead-1',
            speakerName: '技术主管',
            targetNames: ['方案架构师'],
            maxRounds: 2
          }
        })}
      />
    )
    expect(document.querySelector('[data-group-handoff-notice="clarification_limit"]')).toBeTruthy()
    expect(screen.getByText(/Clarification limit reached \(2 rounds\)/i)).toBeTruthy()

    rerender(
      <BotGroupPeerRequestLine
        message={makeMessage({
          handoffNotice: {
            reason: 'clarification_scope',
            speakerBotId: 'lead-1',
            speakerName: '技术主管',
            targetNames: ['法务专员']
          }
        })}
      />
    )
    expect(document.querySelector('[data-group-handoff-notice="clarification_scope"]')).toBeTruthy()
    expect(screen.getByText(/not awaiting clarification/i)).toBeTruthy()
  })

  it('groups Channel Workspace (with Full transcript tag) and Department Deliverables without key collisions', async () => {
    mocks.callBotRpc.mockResolvedValue({
      folderExists: true,
      truncated: false,
      files: [
        {
          relativePath: 'synthesis-notes/turn-spec-1-op1.md',
          name: 'turn-spec-1-op1.md',
          sizeBytes: 18400,
          updatedAt: Date.UTC(2026, 11, 23, 10, 5),
          zone: 'channel',
          fullPath: 'D:\\mock\\warroom\\synthesis-notes\\turn-spec-1-op1.md'
        },
        {
          relativePath: 'pricing.md',
          name: 'pricing.md',
          sizeBytes: 1200,
          updatedAt: Date.UTC(2026, 11, 23, 10, 2),
          zone: 'channel',
          fullPath: 'D:\\mock\\warroom\\pricing.md'
        },
        {
          relativePath: 'pricing.md',
          name: 'pricing.md',
          sizeBytes: 4200,
          updatedAt: Date.UTC(2026, 11, 23, 10, 4),
          zone: 'department',
          zoneLabel: '产品研发部',
          departmentId: 'dept-eng',
          fullPath: 'D:\\mock\\bots\\_departments\\dept-eng\\deliverables\\pricing.md'
        }
      ]
    })
    mocks.openFilePath.mockResolvedValue(true)

    render(<PelagoDepartmentFilesSection group={makeGroup()} offline={false} />)

    await waitFor(() =>
      expect(document.querySelector('[data-pelago-warroom-file-group="department"]')).toBeTruthy()
    )
    expect(document.querySelector('[data-pelago-warroom-file-group="channel"]')).toBeTruthy()
    expect(document.querySelector('[data-pelago-warroom-file-group="transcripts"]')).toBeTruthy()
    expect(screen.getByText(/Channel Workspace/i)).toBeTruthy()
    expect(screen.getByText(/Department · 产品研发部/i)).toBeTruthy()
    expect(screen.getByText('Full Transcripts')).toBeTruthy()
    expect(screen.getByText('Full transcript')).toBeTruthy()

    const deptPricingBtn = document.querySelector(
      '[data-pelago-warroom-file="pricing.md"][data-pelago-warroom-file-zone="department"] button'
    ) as HTMLButtonElement
    expect(deptPricingBtn).toBeTruthy()
    fireEvent.click(deptPricingBtn)
    await waitFor(() =>
      expect(mocks.openFilePath).toHaveBeenCalledWith(
        'D:\\mock\\bots\\_departments\\dept-eng\\deliverables\\pricing.md',
        'local'
      )
    )
  })
})
