// Shared safe-open helper for deliverable and War Room workspace files.
// Only static, non-active, non-formula document/image formats are handed to `shell:openFilePath`;
// spreadsheets/Office docs (formula/remote-template risk), macro docs, HTML/SVG, scripts, ADS paths,
// and unknown types are revealed in the OS file manager (or rejected) instead.
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

const SAFE_DIRECT_OPEN_EXTENSIONS = new Set([
  'md',
  'markdown',
  'txt',
  'pdf',
  'json',
  'yaml',
  'yml',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'log'
])

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

export function basenameOfFilePath(filePath: string): string {
  const parts = filePath.split(/[\\/]+/).filter(Boolean)
  return parts.at(-1) ?? filePath
}

function isSafeLocalFilePathSyntax(filePath: string): boolean {
  if (!filePath || hasControlCharacters(filePath)) {
    return false
  }
  // Reject UNC (`\\host`, `//host`), Windows device prefixes (`\\?\`, `\\.\`), and trailing slashes.
  if (/^(?:[/\\]{2}|[/\\][.?][/\\])/.test(filePath) || /[/\\]$/.test(filePath)) {
    return false
  }
  // Reject any colon outside a leading Windows drive letter (`C:\...` or `C:/...`), blocking Windows ADS (`file.txt:stream`).
  const rest = /^[A-Za-z]:[\\/]/.test(filePath) ? filePath.slice(2) : filePath
  if (rest.includes(':')) {
    return false
  }
  const segments = rest.split(/[\\/]+/).filter(Boolean)
  if (segments.length === 0) {
    return false
  }
  // Reject path traversal segments and trailing dots/spaces that Windows silently strips.
  return segments.every((segment) => segment !== '.' && segment !== '..' && !/[. ]$/.test(segment))
}

export function isSafeDirectOpenDeliverable(filePath: string): boolean {
  if (!isSafeLocalFilePathSyntax(filePath)) {
    return false
  }
  const base = basenameOfFilePath(filePath)
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) {
    return false
  }
  return SAFE_DIRECT_OPEN_EXTENSIONS.has(base.slice(dot + 1).toLowerCase())
}

/** Opens a static document directly on the local desktop host, or reveals active/unknown files in Explorer/Finder. */
export async function openLocalDeliverableOrReveal(filePath: string): Promise<boolean> {
  if (!isSafeLocalFilePathSyntax(filePath)) {
    return false
  }
  try {
    if (
      isSafeDirectOpenDeliverable(filePath) &&
      typeof window.api?.shell?.openFilePath === 'function'
    ) {
      const opened = await window.api.shell.openFilePath(filePath, LOCAL_EXECUTION_HOST_ID)
      if (opened) {
        return true
      }
    }
    if (typeof window.api?.shell?.openInFileManager === 'function') {
      const revealed = await window.api.shell.openInFileManager(filePath, LOCAL_EXECUTION_HOST_ID)
      if (revealed?.ok) {
        return true
      }
    }
  } catch {
    return false
  }
  return false
}

export async function revealLocalFileInManager(filePath: string): Promise<boolean> {
  if (!isSafeLocalFilePathSyntax(filePath)) {
    return false
  }
  try {
    if (typeof window.api?.shell?.openInFileManager === 'function') {
      const revealed = await window.api.shell.openInFileManager(filePath, LOCAL_EXECUTION_HOST_ID)
      return Boolean(revealed?.ok)
    }
  } catch {
    return false
  }
  return false
}

export function formatCompactFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B'
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
