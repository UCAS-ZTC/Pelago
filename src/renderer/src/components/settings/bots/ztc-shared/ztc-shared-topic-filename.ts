// Pure Unicode-safe topic filename normalization & validation helpers for ZtcSharedTopicEditor.
const INVALID_TOPIC_FILENAME_CHARS = /[<>:"/\\|?*\p{Cc}]+/gu
const WINDOWS_RESERVED_TOPIC_STEM = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const MAX_TOPIC_STEM_CODEPOINTS = 60

export function normalizeTopicFilename(raw: string): string {
  const trimmed = raw.trim()
  // Explicitly reject path traversal or path separators instead of silently stripping `../`.
  if (!trimmed || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\')) {
    return ''
  }
  const stem = trimmed
    .replace(/\.md$/i, '')
    .replace(INVALID_TOPIC_FILENAME_CHARS, '-')
    .replace(/\s+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
  const clipped = Array.from(stem)
    .slice(0, MAX_TOPIC_STEM_CODEPOINTS)
    .join('')
    .replace(/^[._-]+|[._-]+$/g, '')
  if (!clipped || WINDOWS_RESERVED_TOPIC_STEM.test(clipped)) {
    return ''
  }
  return `${clipped}.md`
}

export function isValidTopicFilename(filename: string): boolean {
  if (!filename.endsWith('.md')) {
    return false
  }
  const stem = filename.slice(0, -3)
  if (
    !stem ||
    stem.includes('..') ||
    /^[._-]|[._-]$/.test(stem) ||
    /[<>:"/\\|?*\p{Cc}\s]/u.test(stem) ||
    WINDOWS_RESERVED_TOPIC_STEM.test(stem)
  ) {
    return false
  }
  return Array.from(stem).length <= MAX_TOPIC_STEM_CODEPOINTS
}
