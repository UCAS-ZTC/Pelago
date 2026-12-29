import { describe, expect, it } from 'vitest'
import { withoutResultBlock } from './ztc-result-block'

const block = '```orca-result\n{"status":"success","score":91}\n```'

describe('the result block of a reply', () => {
  it('is left out for the reader, also while it is still being written', () => {
    expect(withoutResultBlock(`All done.\n\n${block}`)).toBe('All done.')
    expect(withoutResultBlock(`Before.\n${block}\nAfter.`)).toBe('Before.\n\nAfter.')
    expect(withoutResultBlock('All done.\n\n```orca-result\n{"status":"su')).toBe('All done.')
    expect(withoutResultBlock('All done.\n\n```orca-result')).toBe('All done.')
  })

  it('stays when it is the whole reply, and other code is never touched', () => {
    expect(withoutResultBlock(block)).toBe(block)
    const code = 'See:\n```json\n{"a":1}\n```'
    expect(withoutResultBlock(code)).toBe(code)
    expect(withoutResultBlock('The orca-result block is explained here.')).toBe('The orca-result block is explained here.')
  })
})
