import { describe, expect, it } from 'vitest'
import { approvalNoticeInWords as say, approvalOutcomeInWords } from './im-bridge-approval-notices'

describe('the notice after an approval is answered', () => {
  it('is in the reader language and names the chat app', () => {
    expect(say('Approved via feishu.', 'zh')).toBe('已批准（飞书）')
    expect(say('Rejected via telegram.', 'zh-Hant')).toBe('已拒絕（Telegram）')
    expect(say('允许一次 via feishu.', 'zh')).toBe('允许一次（飞书）')
    expect(say('Approved via feishu.')).toBe('Approved in Feishu.')
    expect(say('已通过 feishu 取消。', 'zh')).toBe('已通过飞书取消。')
  })

  it('says who else answered, or that it is too late', () => {
    for (const late of ['Already resolved in Pelago Desktop.', 'Resolved in Pelago Desktop.', 'Already resolved.']) {
      expect(say(late, 'zh')).toBe('已在 Pelago 桌面端处理。')
    }
    for (const over of [
      'Approval no longer pending.',
      'Approval already resolved or expired.',
      'Resolved or expired during desktop restart.',
      'Proposal P-1 is no longer pending.'
    ]) {
      expect(say(over, 'zh')).toBe('该交互请求已过期或已处理。')
    }
    expect(say('Session host is not active.', 'zh')).toContain('没有在运行')
    expect(say('Session is no longer active.', 'zh')).toContain('没有在运行')
  })

  it('keeps a person\'s note, and leaves out our own words about where', () => {
    expect(say('Approved (预算够).', 'zh')).toBe('已批准（预算够）')
    expect(say('Approved (Desktop/IM).', 'zh')).toBe('已批准')
    expect(say('Rejected (Decided remotely via feishu).', 'zh')).toBe('已拒绝（飞书）')
  })

  it('does not change what nobody sees and the channels compare', () => {
    const silent = { ok: false, toastType: 'warning', toastText: 'Unauthorized action.' } as const
    expect(approvalOutcomeInWords(silent, 'zh')).toEqual(silent)
  })
})
