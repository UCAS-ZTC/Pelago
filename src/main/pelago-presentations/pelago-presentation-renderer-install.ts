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

/** Opt-in SHA-256-verified archive downloader for LibreOffice (strictly refuses unless `allowDownload === true`). */
export async function downloadVerifiedLibreOfficeArchive(args: {
  spec: LibreOfficeInstallSpec
  destinationPath: string
  allowDownload: boolean
  fetchFn?: typeof fetch
  signal?: AbortSignal
}): Promise<{ ok: true; sha256: string; path: string } | { ok: false; error: string }> {
  if (!args.allowDownload) {
    return { ok: false, error: 'LibreOffice download is strictly opt-in; pass allowDownload: true to fetch.' }
  }
  const fetcher = args.fetchFn ?? fetch
  const parsed = new URL(args.spec.url)
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'LibreOffice opt-in download requires an HTTPS URL.' }
  }
  const res = await fetcher(args.spec.url, { signal: args.signal })
  if (!res.ok) {
    return { ok: false, error: `LibreOffice download failed with HTTP ${res.status}.` }
  }
  const bytes = Buffer.from(await res.arrayBuffer())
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
