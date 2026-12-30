import { expect, it } from 'vitest'
import { withRealLineBreaks, withRealLineBreaksIn } from './pelago-direct-written-line-breaks'

const raw = String.raw

it('turns written line breaks into real ones', () => {
  expect(withRealLineBreaks(raw`Done.\n\n- **Table**: a.xlsx.\n- Steps: b.docx.\n\nBoth are in the folder.`)).toBe(
    'Done.\n\n- **Table**: a.xlsx.\n- Steps: b.docx.\n\nBoth are in the folder.'
  )
  expect(withRealLineBreaks(raw`\u5907\u597d\u4e86\n| A | B |\n| - | - |`)).toContain('\n| A | B |\n| - | - |')
  expect(withRealLineBreaks(raw`# Title\r\n\r\n1. One\r\n2. Two`)).toBe('# Title\n\n1. One\n2. Two')
})

it('leaves paths, examples and texts with breaks of their own alone', () => {
  for (const text of [
    raw`Saved to D:\new\notes.txt`,
    raw`See C:\work\n and D:\n2.`,
    ['First line', raw`print("a\n\n- b")`].join('\n'),
    raw`Use \n for a new line`,
    'Nothing here'
  ]) {
    expect(withRealLineBreaks(text), text).toBe(text)
  }
})

it('looks only at the long texts of a tool', () => {
  const args = { title: raw`a\n\n- b`, markdown: raw`a\n\n- b`, span: 1 }
  expect(withRealLineBreaksIn(args)).toEqual({ title: raw`a\n\n- b`, markdown: 'a\n\n- b', span: 1 })
  const plain = { markdown: 'a' }
  expect(withRealLineBreaksIn(plain)).toBe(plain)
})
