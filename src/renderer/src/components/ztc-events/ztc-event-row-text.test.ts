import { describe, expect, it } from 'vitest'
import { eventResultPreview, eventSourceName, readableEventSubject } from './ztc-event-row-text'

const ID = '84494a29-d524-49af-9752-988c1102ac42'

describe('one line of the event history', () => {
  it('names the employee instead of showing an id', () => {
    const employees = new Map([[ID, { name: 'Chief' }]])
    expect(eventSourceName(`bot:${ID}`, employees)).toBe('Chief')
    expect(eventSourceName('bot:removed', employees)).toBe('bot:removed')
    expect(eventSourceName('git:pelago', employees)).toBe('git:pelago')
  })

  it('leaves out subjects that are only an id', () => {
    expect(readableEventSubject(ID)).toBeNull()
    expect(readableEventSubject(undefined)).toBeNull()
    expect(readableEventSubject('nightly-report')).toBe('nightly-report')
  })

  it('shows what was said, the error first, and JSON only when there is no text', () => {
    expect(eventResultPreview({ outcome: 'success', ok: true, outputPreview: 'Done.' })).toBe('Done.')
    expect(eventResultPreview({ error: 'No model', outputPreview: 'partial' })).toBe('No model')
    expect(eventResultPreview({ score: 91 })).toBe('{"score":91}')
    expect(eventResultPreview({})).toBe('')
    expect(eventResultPreview(null)).toBe('')
    expect(eventResultPreview({ outputPreview: 'x'.repeat(500) }).length).toBeLessThanOrEqual(201)
  })
})
