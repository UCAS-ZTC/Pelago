// Shortens openable local absolute file paths inside inline code to their file name while keeping full-path copy.
import type { ClipboardEvent } from 'react'
import { isKnownExtensionlessFilename } from '../../../../../shared/file-links/extensionless-filenames'
import { parseFileLinkLocation } from '../../../../../shared/file-links/file-link-location'
import { normalizeAbsolutePath } from '../../../../../shared/file-links/file-link-path-normalization'
import { routeNativeChatHref } from '../../../../../shared/native-chat/file-access/native-chat-href-routing'

export type ShortenedInlineFilePath = {
  /** Text rendered inside the inline code chip (file name, plus optional :line or :line:col). */
  displayName: string
  /** Bare file name for accessible labels. */
  fileName: string
  /** Exact full path text for tooltips, aria-label, and clipboard copy. */
  fullPath: string
}

const WINDOWS_DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/
const POSIX_LOCAL_ABSOLUTE = /^\/(?!\/)/
const FILE_EXTENSION_PATTERN = /^[^.].*\.[\p{L}][\p{L}\p{N}\p{M}_+-]*$/u
const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'PRE',
  'BLOCKQUOTE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'TR'
])

function isLocalAbsolutePath(pathText: string): boolean {
  return WINDOWS_DRIVE_ABSOLUTE.test(pathText) || POSIX_LOCAL_ABSOLUTE.test(pathText)
}

function isLikelyFileName(name: string): boolean {
  if (!name || name === '.' || name === '..' || /^[A-Za-z]:$/.test(name)) {
    return false
  }
  return FILE_EXTENSION_PATTERN.test(name) || isKnownExtensionlessFilename(name)
}

function normalizeForCompare(pathText: string): string | null {
  const driveFixed = pathText.replace(/^\/(?=[A-Za-z]:[\\/])/, '')
  return normalizeAbsolutePath(driveFixed)?.comparisonKey ?? null
}

/** Returns file-name display info when `rawCodeText` is solely an openable local absolute file path matching `href`. */
export function shortenInlineAbsoluteFilePath(
  href: string | undefined,
  rawCodeText: string
): ShortenedInlineFilePath | null {
  const route = routeNativeChatHref(href)
  if (route.kind !== 'file') {
    return null
  }
  const fullPath = rawCodeText.trim()
  if (!fullPath || /[\r\n]/.test(fullPath)) {
    return null
  }
  const parsed = parseFileLinkLocation(fullPath)
  if (!parsed) {
    return null
  }
  const { pathText, line, column } = parsed
  if (!isLocalAbsolutePath(pathText) || /[\\/]$/.test(pathText)) {
    return null
  }
  const routePath =
    route.pathKind === 'literal'
      ? route.pathText
      : (parseFileLinkLocation(route.pathText)?.pathText ?? route.pathText)
  const codeKey = normalizeForCompare(pathText)
  const hrefKey = normalizeForCompare(routePath)
  if (!codeKey || !hrefKey || codeKey !== hrefKey) {
    return null
  }
  const segments = pathText.split(/[\\/]+/).filter(Boolean)
  const fileName = segments.at(-1) ?? ''
  if (!isLikelyFileName(fileName)) {
    return null
  }
  const displayName =
    line !== null
      ? column !== null
        ? `${fileName}:${line}:${column}`
        : `${fileName}:${line}`
      : fileName
  return { displayName, fileName, fullPath }
}

function serializeFragmentText(root: DocumentFragment): string {
  const parts: string[] = []
  const visit = (node: Node): void => {
    if (node.nodeType === 3) {
      parts.push(node.textContent ?? '')
      return
    }
    if (node.nodeType !== 1) {
      return
    }
    const el = node as Element
    if (el.tagName === 'BR') {
      parts.push('\n')
      return
    }
    const isBlock = BLOCK_TAGS.has(el.tagName)
    if (isBlock && parts.length > 0 && !parts.at(-1)?.endsWith('\n')) {
      parts.push('\n')
    }
    for (let child = el.firstChild; child; child = child.nextSibling) {
      visit(child)
    }
    if (el.tagName === 'P' && el.nextSibling) {
      parts.push('\n\n')
    } else if (isBlock && el.nextSibling) {
      parts.push('\n')
    }
  }
  for (let child = root.firstChild; child; child = child.nextSibling) {
    visit(child)
  }
  return parts.join('')
}

/** Rewrites clipboard copy so selecting shortened file-name chips copies their full absolute path. */
export function copyShortenedFilePathSelection(
  event: ClipboardEvent<HTMLDivElement>,
  root: Element
): void {
  if (event.defaultPrevented || !event.clipboardData) {
    return
  }
  const selection = root.ownerDocument.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) {
    return
  }
  const sourceRange = selection.getRangeAt(0)
  const ancestor = sourceRange.commonAncestorContainer
  const container = ancestor instanceof Element ? ancestor : ancestor.parentElement
  if (!container || !root.contains(container)) {
    return
  }
  const inside = container.closest<HTMLElement>('[data-full-file-path]')
  if (inside && root.contains(inside)) {
    const full = inside.getAttribute('data-full-file-path')
    if (full) {
      event.clipboardData.setData('text/plain', full)
      event.clipboardData.setData('text/html', '')
      event.preventDefault()
    }
    return
  }
  const matched = [...root.querySelectorAll<HTMLElement>('[data-full-file-path]')].filter((el) =>
    sourceRange.intersectsNode(el)
  )
  if (matched.length === 0) {
    return
  }
  const range = sourceRange.cloneRange()
  const first = matched[0]
  const last = matched.at(-1)
  if (first?.contains(range.startContainer)) {
    range.setStartBefore(first)
  }
  if (last?.contains(range.endContainer)) {
    range.setEndAfter(last)
  }
  const fragment = range.cloneContents()
  for (const el of fragment.querySelectorAll<HTMLElement>('[data-full-file-path]')) {
    const full = el.getAttribute('data-full-file-path')
    if (full !== null) {
      el.replaceWith(root.ownerDocument.createTextNode(full))
    }
  }
  for (const el of fragment.querySelectorAll<HTMLElement>('[data-math-source]')) {
    const tex = el.getAttribute('data-math-source')
    if (tex !== null) {
      el.replaceWith(root.ownerDocument.createTextNode(tex))
    }
  }
  event.clipboardData.setData('text/plain', serializeFragmentText(fragment))
  event.clipboardData.setData('text/html', '')
  event.preventDefault()
}
