import { describe, expect, it } from 'vitest'
import { memoryUpdatedWords } from './NativeChatMemoryUpdatedRow'

const t = ((_key: string, english: string, values?: Record<string, unknown>) =>
  english.replace('{{count}}', String(values?.count))) as Parameters<typeof memoryUpdatedWords>[1]
const note = (fields: object) => ({ botId: 'b', added: [], removed: [], topics: [], otherChanges: 0, ...fields })

describe('the line that says an employee remembered something', () => {
  it('goes through the reader\'s language word by word', () => {
    expect(memoryUpdatedWords(note({ added: ['a'] }), t)).toBe('Memory updated \u00b7 1 added')
    expect(
      memoryUpdatedWords(note({ added: ['a', 'b'], removed: ['c'], topics: ['d'], otherChanges: 1 }), t)
    ).toBe('Memory updated \u00b7 2 added \u00b7 1 removed \u00b7 2 changed')
    expect(memoryUpdatedWords(note({}), t)).toBe('Memory updated')
  })
})
