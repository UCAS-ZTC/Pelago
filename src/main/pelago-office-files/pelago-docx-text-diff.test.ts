import { describe, expect, it } from 'vitest'
import { buildDocxFromMarkdown } from './pelago-docx-writer'
import { editDocxBytes, parseEditDocumentChanges } from './pelago-docx-editor'
import { changedPieces } from './pelago-docx-text-diff'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'

const applied = (before: string, after: string): string => {
  let text = before
  for (const { start, end, text: next } of changedPieces(before, after).toReversed()) {
    text = text.slice(0, start) + next + text.slice(end)
  }
  return text
}

describe('the words of a sentence that change', () => {
  it.each([
    ['valid from 2026 for one year', 'valid from 2027 for two years'],
    ['86 per kilo', '82.5 per kilo'],
    ['abc', 'xabc'],
    ['abc', 'abcx'],
    ['abc', 'axbxc'],
    ['one two three', 'three two one'],
    ['aaaa', 'aa'],
    ['all new', 'nothing kept of it at all, really'],
    ['same', 'same'],
    ['gone', '']
  ])('turn %j into %j', (before, after) => {
    expect(applied(before, after)).toBe(after)
    for (const { start, end } of changedPieces(before, after)) {
      expect(end).toBeGreaterThan(start)
    }
  })

  it('are written in one piece when little is kept', () => {
    expect(changedPieces('Payment within three days', 'xyz')).toEqual([{ start: 0, end: 25, text: 'xyz' }])
  })

  it('leave the look of the others alone', () => {
    const source = buildDocxFromMarkdown('Valid from **1 January** 2026 on, for one year.').bytes
    const edited = editDocxBytes(
      source,
      parseEditDocumentChanges([
        { replace: 'Valid from 1 January 2026 on, for one year.', with: 'Valid from 1 January 2027 on, for two years.' }
      ]),
      { label: 'a.docx' }
    )
    const xml = openOoxmlZipArchive(edited.bytes, 'a.docx').readXmlEntry('word/document.xml')!
    const runs = [...xml.matchAll(/<w:r>(.*?)<\/w:r>/gs)].map(([, run]) => ({
      bold: run!.includes('<w:b/>'),
      text: [...run!.matchAll(/<w:t[^>]*>([^<]*)/g)].map(([, text]) => text).join('')
    }))
    expect(runs.map(({ text }) => text).join('')).toBe('Valid from 1 January 2027 on, for two years.')
    expect(runs.filter(({ bold }) => bold).map(({ text }) => text).join('')).toBe('1 January')
  })
})
