import type { ChangelogData } from '../../../shared/updater/update-status-types'
import { ZTC_RELEASE_BASE_URL, ZTC_RELEASE_REPO } from '../../../shared/updater/ztc-release-repo'
import { PELAGO_RELEASE_NOTES } from '../../../shared/ztc-bots/pelago-release-notes'

const SAFE_VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,64})?$/
const REMOTE_TIMEOUT_MS = 4_000
const MAX_REMOTE_BYTES = 64 * 1024
const CONTROL_CHAR_RE = /\p{Cc}+/gu

export type FetchChangelogOptions = {
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

function sanitizeInline(raw: string, maxLen: number): string {
  const clean = raw.replace(CONTROL_CHAR_RE, ' ').replace(/\s+/g, ' ').trim()
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1).trimEnd()}…` : clean
}

/** Converts a GitHub Release markdown body into a concise, plain-text highlight summary. */
export function summarizeRemoteReleaseBody(markdown: string, maxLen = 340): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const snippets: string[] = []
  let inFence = false
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (trimmed.startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence || !trimmed) {
      continue
    }
    if (
      /^#{1,6}\s*$/.test(trimmed) ||
      /^[-*_]{3,}$/.test(trimmed) ||
      trimmed.startsWith('![') ||
      /^\|[\s:|-]+\|$/.test(trimmed) ||
      trimmed.startsWith('<!--')
    ) {
      continue
    }
    // Bound per-line length and use non-overlapping character classes to prevent quadratic ReDoS.
    const bounded = trimmed.slice(0, 1_024)
    const plain = bounded
      .replace(/!\[[^[\]]*\]\([^()]*\)/g, '')
      .replace(/\[([^[\]]+)\]\([^()]*\)/g, '$1')
      .replace(/<[^<>]{1,120}>/g, ' ')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s*\[![A-Z]+\]\s*/, '')
      .replace(/^>\s*/, '')
      .replace(/^[-*+]\s+/, '• ')
      .replace(/[*_`~]/g, '')
      .replace(CONTROL_CHAR_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!plain || plain.length < 4) {
      continue
    }
    snippets.push(plain)
    if (snippets.join(' ').length >= maxLen + 80 || snippets.length >= 6) {
      break
    }
  }
  return sanitizeInline(snippets.join(' '), maxLen)
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string | null> {
  const contentLength = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    return null
  }
  const reader = response.body?.getReader()
  if (!reader) {
    const text = await response.text()
    return Buffer.byteLength(text, 'utf8') <= maxBytes ? text : null
  }
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (!value) {
        continue
      }
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8')
}

function resolveSafeGithubReleaseUrl(rawHtmlUrl: string, fallbackReleaseUrl: string): string {
  if (!rawHtmlUrl || CONTROL_CHAR_RE.test(rawHtmlUrl)) {
    return fallbackReleaseUrl
  }
  try {
    const parsed = new URL(rawHtmlUrl)
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname !== 'github.com' ||
      parsed.username ||
      parsed.password
    ) {
      return fallbackReleaseUrl
    }
    const expectedPathPrefix = `/${ZTC_RELEASE_REPO}/releases/`
    return parsed.pathname.startsWith(expectedPathPrefix) ? parsed.toString() : fallbackReleaseUrl
  } catch {
    return fallbackReleaseUrl
  }
}

async function fetchRemoteGithubReleaseChangelog(
  normalizedIncoming: string,
  options?: FetchChangelogOptions
): Promise<ChangelogData | null> {
  if (!SAFE_VERSION_RE.test(normalizedIncoming)) {
    return null
  }
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch
  if (typeof fetchImpl !== 'function') {
    return null
  }
  const tag = `v${normalizedIncoming}`
  const apiUrl = `https://api.github.com/repos/${ZTC_RELEASE_REPO}/releases/tags/${encodeURIComponent(tag)}`
  const fallbackReleaseUrl = `${ZTC_RELEASE_BASE_URL}/tag/${encodeURIComponent(tag)}`
  const controller = new AbortController()
  const timeoutMs = options?.timeoutMs ?? REMOTE_TIMEOUT_MS
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  timer.unref?.()
  try {
    const response = await fetchImpl(apiUrl, {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Pelago-Updater'
      }
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    const raw = await readBoundedText(response, MAX_REMOTE_BYTES)
    if (!raw) {
      return null
    }
    const parsed = JSON.parse(raw) as {
      name?: unknown
      body?: unknown
      html_url?: unknown
    }
    const title =
      typeof parsed.name === 'string' && parsed.name.trim()
        ? sanitizeInline(parsed.name, 120)
        : `Pelago ${tag}`
    const description =
      typeof parsed.body === 'string' ? summarizeRemoteReleaseBody(parsed.body) : ''
    if (!description) {
      return null
    }
    const rawHtmlUrl = typeof parsed.html_url === 'string' ? parsed.html_url.trim() : ''
    const releaseNotesUrl = resolveSafeGithubReleaseUrl(rawHtmlUrl, fallbackReleaseUrl)
    return {
      release: {
        title,
        description,
        releaseNotesUrl
      },
      releasesBehind: null
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// Resolve release highlights from bundled Pelago notes first, falling back to UCAS-ZTC/Pelago GitHub Release metadata for newer versions.
export async function fetchChangelog(
  incomingVersion: string,
  localVersion: string,
  options?: FetchChangelogOptions
): Promise<ChangelogData | null> {
  const normalizedIncoming = incomingVersion.trim().replace(/^v/i, '')
  const normalizedLocal = localVersion.trim().replace(/^v/i, '')
  const incomingIndex = PELAGO_RELEASE_NOTES.findIndex(
    (entry) => entry.version === normalizedIncoming
  )
  if (incomingIndex !== -1) {
    const localIndex = PELAGO_RELEASE_NOTES.findIndex((entry) => entry.version === normalizedLocal)
    const entry = PELAGO_RELEASE_NOTES[incomingIndex]
    const releasesBehind =
      localIndex === -1 ? null : localIndex - incomingIndex > 0 ? localIndex - incomingIndex : null
    return {
      release: {
        title: entry.titleEn,
        description: entry.descriptionEn,
        chinese: {
          'zh-Hans': { title: entry.titleZh, description: entry.descriptionZh },
          'zh-Hant': { title: entry.titleZhHant, description: entry.descriptionZhHant }
        },
        releaseNotesUrl: entry.releaseNotesUrl
      },
      releasesBehind
    }
  }
  return fetchRemoteGithubReleaseChangelog(normalizedIncoming, options)
}
