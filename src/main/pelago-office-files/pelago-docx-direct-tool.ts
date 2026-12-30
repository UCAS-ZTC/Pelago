// Runs `edit_document` for Pelago Direct and `pelago bot doc edit` (same function, same rules).
import { BLOB_SNAPSHOT_MAX_BYTES } from '../bots/pelago-org/pelago-exec-snapshot-blobs'
import type {
  DirectToolExecutionOutput,
  DirectToolRunContext
} from '../pelago-direct/pelago-direct-tool-runner'
import { withRealLineBreaks } from '../pelago-direct/pelago-direct-written-line-breaks'
import {
  collectEditDocumentImagePaths,
  editDocxBytes,
  formatDocxEditReport,
  parseEditDocumentChanges
} from './pelago-docx-editor'
import { loadDocxMarkdownImages } from './pelago-docx-image-loader'
import {
  readOfficeFile,
  readOfficePath,
  readOptionalOfficeSaveAsPath,
  writeOfficeFile
} from './pelago-office-file-output'

function normalizeChangeLineBreaks(raw: unknown): unknown {
  if (!Array.isArray(raw)) {
    return raw
  }
  return raw.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return item
    }
    const obj = item as Record<string, unknown>
    if (typeof obj.markdown === 'string') {
      return { ...obj, markdown: withRealLineBreaks(obj.markdown) }
    }
    return item
  })
}

export async function execDirectEditDocument(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const sourcePath = readOfficePath(args, '.docx')
  const saveAsPath = readOptionalOfficeSaveAsPath(args, '.docx')
  const changes = parseEditDocumentChanges(normalizeChangeLineBreaks(args.changes))
  const source = await readOfficeFile(ctx, sourcePath)
  const imagePaths = collectEditDocumentImagePaths(changes)
  const loadedImages = await loadDocxMarkdownImages(imagePaths, ctx)
  const result = editDocxBytes(source.bytes, changes, {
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
      formatDocxEditReport({
        displayPath: saved.displayPath,
        savedAsNew: saveAsPath !== undefined && saved.created,
        result,
        shrunkCount: loadedImages.shrunkCount
      }) + noUndoNote,
    isError: false
  }
}

/** Human-readable preview of `edit_document` changes for approval sheets. */
export function editDocumentPreviewText(args: Record<string, unknown>): string | null {
  if (!Array.isArray(args.changes)) {
    return null
  }
  const lines: string[] = []
  if (typeof args.path === 'string' && args.path.trim()) {
    lines.push(`Source: ${args.path.trim()}`)
  }
  if (typeof args.save_as === 'string' && args.save_as.trim()) {
    lines.push(`Save as: ${args.save_as.trim()}`)
  }
  args.changes.slice(0, 30).forEach((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return
    }
    const obj = item as Record<string, unknown>
    if (typeof obj.replace === 'string') {
      lines.push(`${idx + 1}. Replace "${obj.replace}" -> "${String(obj.with ?? '')}"${obj.all ? ' (all)' : ''}`)
    } else if (Object.hasOwn(obj, 'picture')) {
      const action = obj.delete
        ? 'delete'
        : obj.replace_with
          ? `replace with ${String(obj.replace_with)}`
          : [obj.width ? `width=${String(obj.width)}` : '', obj.height ? `height=${String(obj.height)}` : '']
              .filter(Boolean)
              .join(', ')
      lines.push(`${idx + 1}. Picture ${String(obj.picture)}: ${action}`)
    } else if (typeof obj.delete === 'string') {
      lines.push(`${idx + 1}. Delete "${obj.delete}"`)
    } else if (typeof obj.insert_after === 'string') {
      lines.push(`${idx + 1}. Insert after "${obj.insert_after}": ${String(obj.markdown ?? '').slice(0, 120)}`)
    } else if (obj.layout && typeof obj.layout === 'object') {
      lines.push(`${idx + 1}. Layout: ${JSON.stringify(obj.layout)}`)
    }
  })
  return lines.length > 0 ? lines.join('\n') : null
}
