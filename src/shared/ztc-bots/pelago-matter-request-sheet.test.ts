import { expect, it } from 'vitest'
import { formatApprovalFourLinesForLocale } from './pelago-approval-boundary-copy'

it('names the step an employee wants to skip, their reason, and how far a yes goes', () => {
  const lines = formatApprovalFourLinesForLocale(
    {
      actorName: '\u5c0f\u738b',
      taskTitle: '\u5468\u62a5',
      payload: {
        kind: 'matter_request',
        boundary: 'skip_step',
        displayTarget: 'Workflow gate "\u4e8b\u5b9e\u6838\u5bf9" (grounding)',
        what: 'grounding',
        why: '\u6ca1\u6709\u6570\u5b57'
      }
    },
    'zh'
  )
  expect(lines?.matter).toBe('\u5468\u62a5')
  expect(lines?.crossing).toContain('\u4e8b\u5b9e\u6838\u5bf9')
  expect(lines?.crossing).not.toContain('Workflow gate')
  expect(lines?.reason).toContain('\u6ca1\u6709\u6570\u5b57')
  expect(lines?.scope).toBe('\u53ea\u7ba1\u8fd9\u4e00\u4e2a\u73af\u8282\u6216\u5de5\u5177\uff0c\u8fd9\u4ef6\u4e8b\u7ed3\u675f\u5c31\u5931\u6548\u3002')
})
