// Deep part cloning helpers for duplicate_slide (notesSlides, charts, embeddings, tags).
import { extname } from 'node:path'
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { findElementSpans } from '../pelago-office-files/pelago-docx-xml-span'
import {
  normalizePartPath,
  resolvePartTargetPath,
  type PptxPackage
} from './pelago-pptx-edit-package'

export const SLIDE_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'
export const NOTES_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml'
export const CHART_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'
export const THEME_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.theme+xml'
export const TAGS_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.presentationml.tags+xml'

export function getContentTypeForPart(pkg: PptxPackage, partPath: string, fallback: string): string {
  const ctXml = pkg.readXml('[Content_Types].xml') ?? ''
  const want = `/${normalizePartPath(partPath)}`.toLowerCase()
  for (const el of findElementSpans(ctXml, new Set(['Override']))) {
    if ((extractXmlAttr(el.attrs, 'PartName') ?? '').toLowerCase() === want) {
      const ct = extractXmlAttr(el.attrs, 'ContentType')
      if (ct) {
        return ct
      }
    }
  }
  return fallback
}

export function cloneChartPart(pkg: PptxPackage, srcChartPath: string): string {
  const newChartPath = pkg.allocateNumberedPart('ppt/charts', 'chart', 'xml')
  const bytes = pkg.readBytes(srcChartPath)
  if (bytes) {
    pkg.writeBytes(newChartPath, new Uint8Array(bytes))
  }
  pkg.ensureOverrideContentType(newChartPath, getContentTypeForPart(pkg, srcChartPath, CHART_CONTENT_TYPE))
  for (const rel of pkg.readPartRels(srcChartPath)) {
    if (rel.targetMode === 'External') {
      pkg.addPartRel(newChartPath, { id: rel.id, type: rel.type, target: rel.target, external: true })
      continue
    }
    const targetPath = resolvePartTargetPath(srcChartPath, rel.target)
    const targetBytes = pkg.readBytes(targetPath)
    if (!targetBytes) {
      continue
    }
    const ext = extname(targetPath).replace(/^\./, '') || 'xml'
    const low = targetPath.toLowerCase()
    const clonedPath = low.startsWith('ppt/embeddings/')
      ? pkg.allocateNumberedPart('ppt/embeddings', 'Microsoft_Excel_Worksheet', ext)
      : low.startsWith('ppt/charts/')
        ? pkg.allocateNumberedPart('ppt/charts', 'chartAux', ext)
        : targetPath
    if (clonedPath !== targetPath) {
      pkg.writeBytes(clonedPath, new Uint8Array(targetBytes))
      const ct = getContentTypeForPart(pkg, targetPath, '')
      if (ct) {
        pkg.ensureOverrideContentType(clonedPath, ct)
      }
    }
    pkg.addPartRel(newChartPath, {
      id: rel.id,
      type: rel.type,
      target: pkg.relativeTarget(newChartPath, clonedPath)
    })
  }
  return newChartPath
}

export function cloneNotesPart(pkg: PptxPackage, srcNotesPath: string, newSlidePath: string): string {
  const newNotesPath = pkg.allocateNumberedPart('ppt/notesSlides', 'notesSlide', 'xml')
  const notesBytes = pkg.readBytes(srcNotesPath)
  if (notesBytes) {
    pkg.writeBytes(newNotesPath, new Uint8Array(notesBytes))
  }
  pkg.ensureOverrideContentType(newNotesPath, getContentTypeForPart(pkg, srcNotesPath, NOTES_CONTENT_TYPE))
  for (const rel of pkg.readPartRels(srcNotesPath)) {
    if (rel.targetMode === 'External') {
      pkg.addPartRel(newNotesPath, { id: rel.id, type: rel.type, target: rel.target, external: true })
      continue
    }
    const nextTarget = rel.type.toLowerCase().endsWith('/slide')
      ? pkg.relativeTarget(newNotesPath, newSlidePath)
      : pkg.relativeTarget(newNotesPath, resolvePartTargetPath(srcNotesPath, rel.target))
    pkg.addPartRel(newNotesPath, { id: rel.id, type: rel.type, target: nextTarget })
  }
  return newNotesPath
}
