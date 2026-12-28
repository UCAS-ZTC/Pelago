import type { ChangelogData } from '../../../shared/updater/update-status-types'
import { ZTC_RELEASE_BASE_URL, ZTC_RELEASE_REPO } from '../../../shared/updater/ztc-release-repo'
import { summarizeReleaseBody } from './release-body-summary'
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
    const description = typeof parsed.body === 'string' ? summarizeReleaseBody(parsed.body) : ''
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
