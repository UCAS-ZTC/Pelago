import { expect, it } from 'vitest'
import { describeWebFormEntries, readWebFormEntries } from './pelago-web-form-entries'

const HEAD = 'Click [e13] button "Submit"\nURL: https://example.com/form'

it('reads back what was written, without the colon a page puts behind a label', () => {
  const text = describeWebFormEntries([
    { label: 'Customer name:', value: 'Lin' },
    { label: '\u5907\u6ce8\uff1a', value: '- two cups: less ice' }
  ])
  expect(readWebFormEntries(HEAD + text)).toEqual(['Customer name: Lin', '\u5907\u6ce8: - two cups: less ice'])
})

it('says how many entries are left out', () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({ label: `F${i}`, value: 'v'.repeat(100) }))
  const read = readWebFormEntries(HEAD + describeWebFormEntries(entries))
  expect(read.at(-1)).toBe(`(+${30 - (read.length - 1)} more)`)
})

it('finds nothing where no form is sent', () => {
  expect(describeWebFormEntries([])).toBe('')
  expect(readWebFormEntries(HEAD)).toEqual([])
  expect(readWebFormEntries(undefined)).toEqual([])
})
