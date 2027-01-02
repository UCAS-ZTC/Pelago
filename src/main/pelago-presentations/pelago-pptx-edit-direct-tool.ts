// Pelago Direct executor and pre-approval preview formatter for `edit_presentation` (shared with CLI `bot doc edit`).
import { BLOB_SNAPSHOT_MAX_BYTES } from '../bots/pelago-org/pelago-exec-snapshot-blobs'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import type {
  DirectToolExecutionOutput,
  DirectToolRunContext
} from '../pelago-direct/pelago-direct-tool-runner'
import { loadDocxMarkdownImages } from '../pelago-office-files/pelago-docx-image-loader'
import {
  readOfficeFile,
  readOfficePath,
  readOptionalOfficeSaveAsPath,
  writeOfficeFile
} from '../pelago-office-files/pelago-office-file-output'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import { internalNumberInChanges } from './pelago-presentation-grounding-gate'
import {
  collectEditPresentationImagePaths,
  editPptxBytes,
  formatPptxEditReport,
  parseEditPresentationChanges
} from './pelago-pptx-editor'

/** Executes `edit_presentation` (used by Pelago Direct and CLI `pelago bot doc edit`). */
export async function execDirectEditPresentation(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const sourcePath = readOfficePath(args, '.pptx')
  const saveAsPath = readOptionalOfficeSaveAsPath(args, '.pptx')
  const changes = parseEditPresentationChanges(args.changes)
  const internal = internalNumberInChanges(args.changes)
  if (internal) {
    return { text: internal, isError: true }
  }

  let source: Awaited<ReturnType<typeof readOfficeFile>>
  try {
    source = await readOfficeFile(ctx, sourcePath)
  } catch (error) {
    if (isENOENT(error)) {
      throw new OfficeInputError(
        `The PowerPoint file "${sourcePath}" does not exist. Use generate_presentation to create a new deck, or check the file path.`
      )
    }
    throw error
  }

  const imagePaths = collectEditPresentationImagePaths(changes)
  const loadedImages = await loadDocxMarkdownImages(imagePaths, ctx)
  const result = editPptxBytes(source.bytes, changes, {
    label: source.displayPath,
    images: loadedImages.assets
  })
  const saved = await writeOfficeFile(ctx, saveAsPath ?? sourcePath, result.bytes)
  const noUndoNote =
    saveAsPath === undefined && source.bytes.byteLength > BLOB_SNAPSHOT_MAX_BYTES
      ? '\nNote: This file is too large to back up; changing it cannot be undone.'
      : ''
  return {
    text:
      formatPptxEditReport({
        displayPath: saved.displayPath,
        savedAsNew: saveAsPath !== undefined && saved.created,
        result,
        shrunkCount: loadedImages.shrunkCount
      }) + noUndoNote,
    isError: false
  }
}

/** Human-readable preview of `edit_presentation` changes for pre-approval review sheets. */
export function formatEditPresentationPreview(args: Record<string, unknown>): string | null {
  if (!Array.isArray(args.changes)) {
    return null
  }
  const lines: string[] = []
  if (typeof args.path === 'string' && args.path.trim()) {
    lines.push(
      typeof args.save_as === 'string' && args.save_as.trim()
        ? `Edit ${args.path.trim()} -> ${args.save_as.trim()}`
        : `Edit ${args.path.trim()}`
    )
  }
  args.changes.slice(0, 30).forEach((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return
    }
    const obj = item as Record<string, unknown>
    const slidePrefix = typeof obj.slide === 'number' ? `Slide ${obj.slide}: ` : ''
    if (typeof obj.replace === 'string') {
      lines.push(`${idx + 1}. ${slidePrefix}Replace "${obj.replace}" -> "${String(obj.with ?? '')}"${obj.all ? ' (all)' : ''}`)
    } else if (typeof obj.delete_slide === 'number') {
      lines.push(`${idx + 1}. Delete slide ${obj.delete_slide}`)
    } else if (typeof obj.move_slide === 'number') {
      lines.push(`${idx + 1}. Move slide ${obj.move_slide} -> position ${String(obj.to ?? '')}`)
    } else if (typeof obj.duplicate_slide === 'number') {
      lines.push(`${idx + 1}. Duplicate slide ${obj.duplicate_slide}`)
    } else if (obj.add_slide && typeof obj.add_slide === 'object' && !Array.isArray(obj.add_slide)) {
      const s = obj.add_slide as Record<string, unknown>
      lines.push(
        `${idx + 1}. Add slide after ${String(s.after ?? 'end')}: "${String(s.title ?? '').slice(0, 60)}"`
      )
    } else if (typeof obj.add_picture === 'string') {
      const place = typeof obj.place === 'string' ? ` (${obj.place})` : ''
      lines.push(`${idx + 1}. ${slidePrefix}Add picture ${obj.add_picture}${place}`)
    } else if (typeof obj.chart === 'number') {
      const mode = Object.hasOwn(obj, 'set') ? 'update values' : 'replace data'
      lines.push(`${idx + 1}. ${slidePrefix}Chart #${obj.chart}: ${mode}`)
    } else if (Object.hasOwn(obj, 'picture')) {
      const action = obj.delete
        ? 'delete'
        : `replace with ${String(obj.replace_with ?? '')}${obj.fit ? ` (${String(obj.fit)})` : ''}`
      lines.push(`${idx + 1}. ${slidePrefix}Picture ${String(obj.picture)}: ${action}`)
    } else if (typeof obj.set_title === 'string') {
      lines.push(`${idx + 1}. ${slidePrefix}Set title -> "${obj.set_title.slice(0, 80)}"`)
    } else if (Array.isArray(obj.bullets)) {
      lines.push(`${idx + 1}. ${slidePrefix}Set bullets (${obj.bullets.length} items)`)
    } else if (typeof obj.notes === 'string') {
      lines.push(`${idx + 1}. ${slidePrefix}Set notes (${obj.notes.length} chars)`)
    } else if (typeof obj.cell === 'string') {
      const tbl = typeof obj.table === 'number' ? `Table #${obj.table} ` : ''
      lines.push(`${idx + 1}. ${slidePrefix}${tbl}cell ${obj.cell} -> "${String(obj.value ?? '').slice(0, 60)}"`)
    }
  })
  if (args.changes.length > 30) {
    lines.push(`... (+${args.changes.length - 30} more changes)`)
  }
  return lines.length > 0 ? lines.join('\n') : null
}
