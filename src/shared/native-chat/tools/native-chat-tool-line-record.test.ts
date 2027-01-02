// A look into the record of a chat is told in words, never as a file "chat:M4" that cannot be opened.
import { describe, expect, it } from 'vitest'
import { nativeChatToolLineLabel } from './native-chat-tool-line-label'

const row = (path: string, output?: string) =>
  nativeChatToolLineLabel(
    { type: 'tool-call', name: 'read_file', input: { path }, state: output === undefined ? 'running' : 'completed' },
    output === undefined ? undefined : { type: 'tool-result', output }
  )

describe('the row of a look into the chat record', () => {
  it('names the matter by its title', () => {
    for (const number of ['M4', 'T14']) {
      expect(
        row(`chat:${number}`, `File: chat:${number} (lines 1-9 of 9)\n1: ${number} \u00b7 Reading day\n2: Every message`)
      ).toMatchObject({ verb: 'readRecord', target: 'Reading day', filePath: null, command: false })
    }
  })

  it('names the words of a search, and nothing while it is not known', () => {
    expect(row('chat:find forty chairs', 'Found in 2 turns')).toMatchObject({ verb: 'readRecord', target: 'forty chairs' })
    expect(row('chat:22222222/find chairs', '')).toMatchObject({ target: 'chairs' })
    expect(row('chat:M4')).toMatchObject({ verb: 'readingRecord', target: '', filePath: null })
    expect(row('chat:list', '2 of 2 matters')).toMatchObject({ verb: 'readRecord', target: '' })
  })

  it('leaves every file as it was', () => {
    expect(row('D:\\work\\plan.md', 'File: plan.md')).toMatchObject({ verb: 'read', target: 'plan.md', filePath: 'D:\\work\\plan.md' })
  })
})
