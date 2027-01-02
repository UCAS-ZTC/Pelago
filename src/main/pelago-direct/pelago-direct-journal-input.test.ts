import { describe, expect, it } from 'vitest'
import { scrubAndBoundDirectInput } from './pelago-direct-journal-input'

describe('what an employee sees of its own earlier call', () => {
  it('shows the cells of a table as they were written', () => {
    const call = { path: 'halls.xlsx', sheets: [{ name: 'Halls', rows: [['North', 180, null], ['South', 220, true]] }] }
    expect(scrubAndBoundDirectInput(call, [])).toEqual(call)
  })

  it('says of deeper parts that they were sent, and still hides secrets in cells', () => {
    const secret = ['sk', 'proj', 'example', 'x'.repeat(24)].join('-')
    const shown = JSON.stringify(
      scrubAndBoundDirectInput({ a: [{ rows: [[secret, { deep: 'value' }]] }] }, [secret])
    )
    expect(shown).not.toContain(secret)
    expect(shown).not.toContain('value')
    expect(shown).toContain('the call had it in full')
  })
})
