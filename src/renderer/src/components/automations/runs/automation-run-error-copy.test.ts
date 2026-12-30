import { describe, expect, it } from 'vitest'
import { automationRunErrorText } from './automation-run-error-copy'

describe('automationRunErrorText', () => {
  it("says in plain words what Pelago's own notes mean", () => {
    const text = automationRunErrorText({
      error: 'reasoning_only_empty_response: Completed with reasoning only and no visible answer.'
    })
    expect(text).toBe('Only thought about it this time, without writing an answer.')
  })

  it('leaves every other text as it is', () => {
    expect(automationRunErrorText({ error: 'The disk is full.' })).toBe('The disk is full.')
    expect(automationRunErrorText({ error: null })).toBeNull()
  })
})
