import { expect, it } from 'vitest'
import { filePathsNamedIn } from './pelago-workflow-file-paths'

it('takes a path to its end, also through a folder that starts with a dot', () => {
  const report = 'C:\\Users\\ann\\.orca\\bots\\_shared\\deliverables\\\u65e5\u62a5-2026-12-29.docx'
  expect(filePathsNamedIn(`Saved: \`${report}\`, and C:/out/v1.2/sum.xlsx.`)).toEqual([
    report,
    'C:/out/v1.2/sum.xlsx'
  ])
  expect(filePathsNamedIn('In /home/ann/.orca/bots/report.pdf\uff0cdone')).toEqual([
    '/home/ann/.orca/bots/report.pdf'
  ])
  expect(filePathsNamedIn('See https://example.com/a.html and D:\\work\\.git\\hooks')).toEqual([])
})
