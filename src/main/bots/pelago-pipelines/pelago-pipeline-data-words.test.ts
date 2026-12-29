import { describe, expect, it } from 'vitest'
import { readableAnswer } from './pelago-pipeline-data-words'
import { parseJsonOrTextOutput } from './pelago-pipeline-step-prompt'

const fence = '```'
const data = {
  conclusion: 'All figures match',
  figures: [
    { month: '1', shop: 'East', amount: 12000 },
    { month: '1', shop: 'West|2', amount: 9800, extra: { deep: 1 } }
  ],
  checked: ['a', 'b'],
  totals: { East: 38350, more: [1] },
  empty: ''
}
const block = `${fence}orca-result\n${JSON.stringify(data, null, 2)}\n${fence}`

describe('a step that answers with data only', () => {
  it('is shown as lines and a table, never as code', () => {
    const { summary, conclusion } = parseJsonOrTextOutput(block, 'json')
    expect(conclusion).toBe('All figures match')
    expect(summary).toBe(
      [
        '- **conclusion**: All figures match',
        '',
        '**figures**',
        '',
        '| month | shop | amount |',
        '| --- | --- | --- |',
        '| 1 | East | 12000 |',
        '| 1 | West/2 | 9800 |',
        '',
        '- **checked**: a, b',
        '- **East**: 38350'
      ].join('\n')
    )
    expect(parseJsonOrTextOutput(JSON.stringify(data), 'json').summary).toBe(summary)
  })

  it('gives long entries of a list a line each', () => {
    const risks = ['The price of exactly ten pieces changes', 'No test covers eleven pieces or a negative count']
    expect(readableAnswer('{}', { ok: true, risks })).toBe(`- **ok**: true\n- **risks**:\n  - ${risks[0]}\n  - ${risks[1]}`)
  })

  it('keeps the words of the answer when there are any, and its own summary first of all', () => {
    expect(parseJsonOrTextOutput(`Everything is fine.\n\n${block}`, 'json').summary).toBe('Everything is fine.')
    expect(parseJsonOrTextOutput('{"status":"ok","summary":"Done"}', 'json').summary).toBe('Done')
    expect(readableAnswer('{"a":{"b":{"c":1}}}', { a: { b: { c: 1 } } })).toBe('{"a":{"b":{"c":1}}}')
  })
})
