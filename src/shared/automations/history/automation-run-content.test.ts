import { expect, it } from 'vitest'
import { getAutomationRunContent } from './automation-run-content'

it('shows what a run said or why it failed, never why its usage is unknown', () => {
  const saved = {
    error: null,
    usage: { unavailableMessage: 'Usage is only collected for completed automation runs.' }
  }
  expect(getAutomationRunContent(saved, '没有输出。')).toBe('没有输出。')
  expect(getAutomationRunContent({ ...saved, error: '没有模型' }, '没有输出。')).toBe('没有模型')
})
