// Local LibreOffice detection & opt-in SHA-256-verified archive installer (never auto-downloads silently).
import { createHash } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { access, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'

export type LibreOfficeInstallSpec = {
  version: string
  url: string
  expectedSha256: string
  executableRelPath: string
}

export type PresentationRendererDetection = {
  available: boolean
  executablePath: string | null
  source: 'env' | 'managed' | 'system' | 'none'
  managedInstallDir: string | null
}

function getManagedLibreOfficeDir(): string | null {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    const userData = getAppEnvironment().getPath('userData')
    return userData ? join(userData, 'pelago-libreoffice') : null
  } catch {
    return null
  }
}

function systemLibreOfficeCandidates(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    return [
      join(pf, 'LibreOffice', 'program', 'soffice.exe'),
      join(pf86, 'LibreOffice', 'program', 'soffice.exe')
    ]
  }
  if (platform === 'darwin') {
    return [
      '/Applications/LibreOffice.app/Contents/MacOS/soffice',
      '/usr/local/bin/soffice',
      '/opt/homebrew/bin/soffice'
    ]
  }
  return ['/usr/bin/soffice', '/usr/bin/libreoffice', '/usr/local/bin/soffice', '/snap/bin/libreoffice']
}

async function firstExecutable(candidates: readonly string[]): Promise<string | null> {
  const mode = process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK
  for (const candidate of candidates) {
    try {
      await access(candidate, mode)
      return candidate
    } catch {
      // Try next candidate.
    }
  }
  return null
}

/** Detects a local or managed LibreOffice executable without performing any network download. */
export async function detectLibreOfficeRenderer(options?: {
  explicitPath?: string
  platform?: NodeJS.Platform
}): Promise<PresentationRendererDetection> {
  const managedDir = getManagedLibreOfficeDir()
  const envPath = (options?.explicitPath ?? process.env.PELAGO_LIBREOFFICE_PATH ?? '').trim()
  if (envPath) {
    const found = await firstExecutable([envPath])
    if (found) {
      return { available: true, executablePath: found, source: 'env', managedInstallDir: managedDir }
    }
  }
  if (managedDir) {
    const managedCandidates =
      (options?.platform ?? process.platform) === 'win32'
        ? [join(managedDir, 'program', 'soffice.exe')]
        : [join(managedDir, 'program', 'soffice'), join(managedDir, 'soffice')]
    const managed = await firstExecutable(managedCandidates)
    if (managed) {
      return { available: true, executablePath: managed, source: 'managed', managedInstallDir: managedDir }
    }
  }
  const sys = await firstExecutable(systemLibreOfficeCandidates(options?.platform))
  if (sys) {
    return { available: true, executablePath: sys, source: 'system', managedInstallDir: managedDir }
  }
  return { available: false, executablePath: null, source: 'none', managedInstallDir: managedDir }
}

export const MAX_LIBREOFFICE_ARCHIVE_BYTES = 600 * 1024 * 1024
const MAX_DOWNLOAD_REDIRECTS = 5
export const ALLOWED_LIBREOFFICE_DOWNLOAD_HOSTS: ReadonlySet<string> = new Set([
  'download.libreoffice.org',
  'download.documentfoundation.org',
  'downloadarchive.documentfoundation.org',
  'mirrors.documentfoundation.org',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com'
])

function isPrivateOrForbiddenHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!lower || lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) {
    return true
  }
  if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower)
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])]
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) {
      return true
    }
  }
  return false
}

function validateDownloadUrl(rawUrl: string, allowedHosts: ReadonlySet<string>): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, error: 'LibreOffice opt-in download URL is malformed.' }
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'LibreOffice opt-in download requires an HTTPS URL.' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'LibreOffice opt-in download URL must not contain embedded credentials.' }
  }
  const host = parsed.hostname.toLowerCase()
  if (isPrivateOrForbiddenHost(host)) {
    return { ok: false, error: `LibreOffice opt-in download blocked private/loopback host "${host}".` }
  }
  if (!allowedHosts.has(host)) {
    return { ok: false, error: `LibreOffice opt-in download host "${host}" is not in the official allowlist.` }
  }
  return { ok: true, url: parsed }
}

async function readBoundedResponseBytes(res: Response, maxBytes: number): Promise<Buffer | null> {
  const contentLen = Number.parseInt(res.headers?.get?.('content-length') ?? '', 10)
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    return null
  }
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks: Buffer[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) { break }
        if (!value) { continue }
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined)
          return null
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
      }
    } finally {
      reader.releaseLock()
    }
    return Buffer.concat(chunks, total)
  }
  const bytes = Buffer.from(await res.arrayBuffer())
  return bytes.byteLength > maxBytes ? null : bytes
}

/** Opt-in SHA-256-verified archive downloader for LibreOffice (strictly refuses unless `allowDownload === true`). */
export async function downloadVerifiedLibreOfficeArchive(args: {
  spec: LibreOfficeInstallSpec
  destinationPath: string
  allowDownload: boolean
  fetchFn?: typeof fetch
  signal?: AbortSignal
  maxBytes?: number
  allowedHosts?: ReadonlySet<string>
}): Promise<{ ok: true; sha256: string; path: string } | { ok: false; error: string }> {
  if (!args.allowDownload) {
    return { ok: false, error: 'LibreOffice download is strictly opt-in; pass allowDownload: true to fetch.' }
  }
  const fetcher = args.fetchFn ?? fetch
  const allowedHosts = args.allowedHosts ?? ALLOWED_LIBREOFFICE_DOWNLOAD_HOSTS
  const maxBytes = args.maxBytes ?? MAX_LIBREOFFICE_ARCHIVE_BYTES
  let currentUrl = args.spec.url
  let res: Response | null = null

  for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop += 1) {
    const check = validateDownloadUrl(currentUrl, allowedHosts)
    if (!check.ok) {
      return check
    }
    const candidate = await fetcher(check.url.href, { signal: args.signal, redirect: 'manual' })
    if (candidate.status >= 300 && candidate.status < 400) {
      const location = candidate.headers?.get?.('location')
      if (!location) {
        return { ok: false, error: `LibreOffice download redirect (${candidate.status}) missing Location header.` }
      }
      if (hop >= MAX_DOWNLOAD_REDIRECTS) {
        return { ok: false, error: `LibreOffice download exceeded maximum ${MAX_DOWNLOAD_REDIRECTS} redirects.` }
      }
      currentUrl = new URL(location, check.url).href
      continue
    }
    res = candidate
    break
  }
  if (!res) {
    return { ok: false, error: 'LibreOffice download failed before receiving a final response.' }
  }
  if (!res.ok) {
    return { ok: false, error: `LibreOffice download failed with HTTP ${res.status}.` }
  }
  const bytes = await readBoundedResponseBytes(res, maxBytes)
  if (!bytes) {
    return { ok: false, error: `LibreOffice download exceeded maximum allowed archive size (${maxBytes} bytes).` }
  }
  const actualSha = createHash('sha256').update(bytes).digest('hex')
  if (actualSha.toLowerCase() !== args.spec.expectedSha256.toLowerCase()) {
    return {
      ok: false,
      error: `SHA-256 mismatch for LibreOffice ${args.spec.version}: expected ${args.spec.expectedSha256}, got ${actualSha}.`
    }
  }
  await writeFile(args.destinationPath, bytes)
  return { ok: true, sha256: actualSha, path: args.destinationPath }
}
