import { expect, it } from 'vitest'
import { translateZh as t } from '@/i18n/catalog-translate.test-fixture'
import { memorySourceWords, proposalActorWords } from './pelago-memory-source'

it.each([
  ['Desktop Owner Chat', '和你的对话'],
  ['[Desktop Owner Chat | bot=小李]', '和你的对话'],
  ['Feishu Owner DM', '你在飞书上的私聊'],
  ['Telegram Owner DM', '你在 Telegram 上的私聊'],
  ['Accepted task: 写周报', '验收通过的任务：写周报'],
  ['SOP Pipeline "周报"', '产线：周报'],
  ['War Room #发布 (工程部)', '群聊 #发布 (工程部)'],
  ['小李', '小李'],
  ['客户会议纪要', '客户会议纪要']
])('%s', (stored, shown) => {
  expect(memorySourceWords(stored, t)).toBe(shown)
})

it('names Pelago itself for its own memory notes', () => {
  expect(proposalActorWords('Pelago Memory')).toBe('Pelago')
  expect(proposalActorWords('小李')).toBe('小李')
})
