import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../native-chat-types'
import { projectNativeChatTranscriptMessages } from '../native-chat-transcript-projection'
import { foldApprovalNotices } from './fold-approval-notices'

function statusRow(
  id: string,
  text: string,
  approvalNotice?: {
    proposalId: string
    state: 'waiting' | 'approved' | 'rejected'
    deciderName?: string
    purpose?: string
  }
): NativeChatMessage {
  return {
    id,
    role: 'system',
    source: 'transcript',
    timestamp: 1000,
    blocks: [
      {
        type: 'text',
        text,
        tone: 'notice',
        presentation: 'turn-notice',
        ...(approvalNotice ? { approvalNotice } : {})
      }
    ]
  }
}

describe('foldApprovalNotices', () => {
  it('leaves legacy chats without approvalNotice untouched', () => {
    const legacy = [
      statusRow('m1', 'Waiting for Founder approval (exec.shell): Run terminal command: npm test.')
    ]
    expect(foldApprovalNotices(legacy)).toBe(legacy)
    expect(projectNativeChatTranscriptMessages(legacy)).toEqual(legacy)
  })

  it('keeps a pending waiting row unchanged until a decision arrives', () => {
    const waiting = [
      statusRow('m1', 'Waiting for Founder approval (exec.shell): Run terminal command: npm test.', {
        proposalId: 'P-11111111',
        state: 'waiting'
      })
    ]
    expect(foldApprovalNotices(waiting)).toBe(waiting)
  })

  it('merges an appended decision row into the matching waiting row and hides the duplicate', () => {
    const wait = statusRow(
      'm1',
      'Waiting for manager "测试主管" to approve (exec.shell): Run terminal command: npm test.',
      { proposalId: 'P-22222222', state: 'waiting' }
    )
    const decided = statusRow(
      'm2',
      'Approved by "测试主管" (exec.shell): Run terminal command: npm test.',
      { proposalId: 'P-22222222', state: 'approved', deciderName: '测试主管' }
    )

    const projected = projectNativeChatTranscriptMessages([wait, decided])
    expect(projected).toHaveLength(1)
    expect(projected[0]!.id).toBe('m1')
    expect(projected[0]!.blocks[0]).toMatchObject({
      type: 'text',
      text: wait.blocks[0]!.type === 'text' ? wait.blocks[0]!.text : '',
      approvalNotice: {
        proposalId: 'P-22222222',
        state: 'approved',
        deciderName: '测试主管'
      }
    })

    // Repeated projection reuses the cached merged row identity.
    const projectedAgain = projectNativeChatTranscriptMessages([wait, decided])
    expect(projectedAgain[0]).toBe(projected[0])
  })

  it('merges owner override (no deciderName) and keeps standalone decision rows when no waiting row is present', () => {
    const wait = statusRow(
      'm1',
      'Waiting for manager "测试主管" to approve (exec.shell): Run terminal command: npm test.',
      { proposalId: 'P-33333333', state: 'waiting' }
    )
    const ownerRejected = statusRow(
      'm2',
      'Rejected (exec.shell): Run terminal command: npm test.',
      { proposalId: 'P-33333333', state: 'rejected' }
    )
    const standalone = statusRow(
      'm3',
      'Approved (exec.file_delete): Delete file old.txt.',
      { proposalId: 'P-44444444', state: 'approved' }
    )

    const result = foldApprovalNotices([wait, ownerRejected, standalone])
    expect(result).toHaveLength(2)
    expect(result[0]!.blocks[0]).toMatchObject({
      approvalNotice: { proposalId: 'P-33333333', state: 'rejected' }
    })
    expect(
      result[0]!.blocks[0]!.type === 'text'
        ? result[0]!.blocks[0]!.approvalNotice?.deciderName
        : undefined
    ).toBeUndefined()
    expect(result[1]).toBe(standalone)
  })

  it('preserves purpose when folding an outcome row into its matching waiting row', () => {
    const wait = statusRow(
      'm1',
      'Waiting for Founder approval (exec.shell): Run terminal command: python check.py.',
      { proposalId: 'P-55555555', state: 'waiting', purpose: '检查表格里的合计对不对' }
    )
    const decidedWithoutPurpose = statusRow(
      'm2',
      'Approved (exec.shell): Run terminal command: python check.py.',
      { proposalId: 'P-55555555', state: 'approved' }
    )

    const projected = projectNativeChatTranscriptMessages([wait, decidedWithoutPurpose])
    expect(projected).toHaveLength(1)
    expect(projected[0]!.blocks[0]).toMatchObject({
      approvalNotice: {
        proposalId: 'P-55555555',
        state: 'approved',
        purpose: '检查表格里的合计对不对'
      }
    })
  })
})
