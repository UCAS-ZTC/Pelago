import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import { filesThatDoNotFit } from '../pelago-claims/claims-files-fit'
import { formatDeliverableFileFactLine } from './pelago-deliverable-criteria-match'
import { inspectDeliverableFileFacts } from './pelago-deliverable-file-facts'

// The same reader, without the worker thread that only the built app has.
vi.mock('../../google/google-pdf-text-client', async () => ({ pdfTextViaWorker: (await import('../../google/google-pdf-text')).pdfText }))

const folder = mkdtempSync(join(tmpdir(), 'pelago-pdf-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const pdfOf = (pages: number): string => {
  const words = 'BT /F1 12 Tf 72 720 Td (Schedule) Tj ET'
  const kids = Array.from({ length: pages }, (_, index) => `${index + 5} 0 R`).join(' ')
  const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${words.length} >>\nstream\n${words}\nendstream`,
    ...Array.from({ length: pages }, () => page)
  ]
  let text = '%PDF-1.4\n'
  const places = objects.map((body, index) => {
    const at = text.length
    text += `${index + 1} 0 obj\n${body}\nendobj\n`
    return `${String(at).padStart(10, '0')} 00000 n \n`
  })
  const size = objects.length + 1
  return `${text}xref\n0 ${size}\n0000000000 65535 f \n${places.join('')}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${text.length}\n%%EOF\n`
}

it('counts the pages of a PDF, and says nothing of one it cannot read', async () => {
  const path = join(folder, 'schedule.pdf')
  writeFileSync(path, pdfOf(2))
  const fact = await inspectDeliverableFileFacts(path)
  expect(formatDeliverableFileFactLine(fact)).toContain('; 2 page(s)')
  expect(filesThatDoNotFit({ title: '\u6d41\u7a0b\u8868\uff0c\u4e00\u9875 PDF', body: '' }, [fact])).toMatchObject([{ what: 'pages', has: 2, wants: 1 }])
  writeFileSync(path, 'no pdf at all')
  expect(await inspectDeliverableFileFacts(path)).toMatchObject({ readable: true })
  expect((await inspectDeliverableFileFacts(path)).pdfPages).toBeUndefined()
})
