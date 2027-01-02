// The words of a file as its reader sees them, for looking a number up in it.
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { extractDocxBodyText } from '../../pelago-grounding/pelago-ooxml-source-parser'
import { extractPptxGroundingSource } from '../../pelago-grounding/pelago-pptx-source-parser'
import { readXlsxWorksheets } from '../../pelago-grounding/pelago-xlsx-worksheets'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

const MAX_BYTES = 20 * 1024 * 1024

/** A table row by row, so that a name and its number stand side by side. */
const textOfTable = (bytes: Uint8Array): string =>
  readXlsxWorksheets(bytes)
    .flatMap(({ rows }) => rows.map(({ cells }) => [...cells].toSorted(([a], [b]) => a - b).map(([, { displayText }]) => displayText).join('\t')))
    .join('\n')

/** Null for a file that cannot be read as words. */
export async function textOfPiece(path: string): Promise<{ name: string; text: string } | null> {
  const name = basename(path)
  try {
    const file = windowsFsPath(path)
    if ((await stat(file)).size > MAX_BYTES) {
      return null
    }
    const bytes = await readFile(file)
    switch (extname(name).toLowerCase()) {
      case '.docx':
        return { name, text: extractDocxBodyText(bytes, name) }
      case '.xlsx':
        return { name, text: textOfTable(bytes) }
      case '.pptx':
        return { name, text: extractPptxGroundingSource(bytes, name, MAX_BYTES).text }
      case '.pdf':
        return null
      default:
        return { name, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    }
  } catch {
    return null
  }
}
