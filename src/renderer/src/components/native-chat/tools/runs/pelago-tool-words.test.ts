import { expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { nativeChatToolRunHeader } from '../../../../../../shared/native-chat/tools/native-chat-tool-run-header'
import { describeToolInput } from '../../../../../../shared/native-chat/tools/native-chat-tool-summary'
import type { NativeChatBlock } from '../../../../../../shared/native-chat/native-chat-types'
import zh from '../../../../../../shared/i18n/pelago-zh.json'
import { pelagoToolWords } from './pelago-tool-words'

const zhWords = zh.pelago.toolWords as Record<string, string>
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the words only pass a key and a fallback
const t = ((key: string, fallback: string) =>
  (key === 'pelago.toolSearch.find' ? zh.pelago.toolSearch.find : undefined) ??
  zhWords[key.replace('pelago.toolWords.', '')] ?? fallback) as Translate

function lineFor(name: string, input: unknown): string | null {
  const call: NativeChatBlock = { type: 'tool-call', name, input, state: 'running' }
  return nativeChatToolRunHeader([call], {
    activeTurnIsWorking: true,
    ownToolWords: (toolName) => pelagoToolWords(toolName, t)
  }).latestCallLabel
}

const TASK = {
  acceptance_criteria: '1) 只读查看自己所在文件夹',
  body: '只读查看，不要改文件。',
  title: '由测试专员只读查看自己文件夹',
  to_bot: '测试主管'
}

it('names a task being assigned by its title, in the language of the app', () => {
  expect(lineFor('delegation_dispatch', TASK)).toBe('分配任务 由测试专员只读查看自己文件夹')
  expect(describeToolInput(JSON.stringify(TASK))).toBe('由测试专员只读查看自己文件夹')
})

it('leaves raw arguments out when none of them reads as words', () => {
  expect(lineFor('delegation_action', { action: 'accept', delegation_id: 'D-1' })).toBe('处理汇报')
})

it('still shows the arguments of a tool Pelago has no words for', () => {
  expect(lineFor('some_tool', { limit: 3 })).toBe('some_tool {"limit":3}')
})

it('prefers what a call acts on over a title', () => {
  expect(describeToolInput({ title: 'Docs', url: 'https://example.com' })).toBe(
    'https://example.com'
  )
})

it('names the search for a tool the same on every engine, with what was looked for', () => {
  expect(lineFor('find_tools', { query: '撤销' })).toBe('查找可用的工具 撤销')
  expect(lineFor('enable_tools', { query: '撤销' })).toBe('查找可用的工具 撤销')
})
