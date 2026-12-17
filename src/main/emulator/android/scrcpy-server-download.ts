import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { get } from 'node:https'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web'
import type { IncomingMessage } from 'node:http'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import {
  resolveEnvProxyUrl,
  sendEnvProxyRequest
} from '../../model-fabric/model-fabric-env-proxy'
import { getMainHttpClient } from '../../network/http-client'
import { EmulatorError } from '../emulator-errors'
import { emulatorFailureText } from '../../../shared/emulator/emulator-failure-copy'
import { emulatorProbe, emulatorProbeError } from '../emulator-probe'
import { SCRCPY_SERVER_VERSION } from './scrcpy-server-deploy'

// Cache the version-pinned release asset as .jar; GitHub publishes it without that extension.
const DOWNLOAD_URL = `https://github.com/Genymobile/scrcpy/releases/download/v${SCRCPY_SERVER_VERSION}/scrcpy-server-v${SCRCPY_SERVER_VERSION}`
const MIN_VALID_BYTES = 10_000
const DOWNLOAD_TIMEOUT_MS = 30_000
const MAX_REDIRECTS = 5

function isDirectProxyResolution(resolved: string): boolean {
  return resolved
    .split(';')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0)
    .every((entry) => entry === 'DIRECT')
}

export function scrcpyServerJarPath(): string {
  return join(
    getAppEnvironment().getPath('userData'),
    'scrcpy',
    `scrcpy-server-v${SCRCPY_SERVER_VERSION}.jar`
  )
}

export function isScrcpyServerJarReady(): boolean {
  try {
    const path = scrcpyServerJarPath()
    return existsSync(path) && statSync(path).size >= MIN_VALID_BYTES
  } catch {
    return false
  }
}

let inFlightDownload: Promise<string> | null = null

export async function ensureScrcpyServerJar(): Promise<string> {
  const path = scrcpyServerJarPath()
  if (isScrcpyServerJarReady()) {
    return path
  }
  if (!inFlightDownload) {
    inFlightDownload = downloadScrcpyServerJar(path).finally(() => {
      inFlightDownload = null
    })
  }
  return inFlightDownload
}

async function downloadScrcpyServerJar(path: string): Promise<string> {
  emulatorProbe('scrcpy.jar.download.start', { url: DOWNLOAD_URL, dest: path })
  mkdirSync(dirname(path), { recursive: true })
  const downloadPath = `${path}.download`
  try {
    await downloadScrcpyUrlTo(DOWNLOAD_URL, downloadPath)
    if (statSync(downloadPath).size < MIN_VALID_BYTES) {
      throw new EmulatorError('emulator_helper_failed', emulatorFailureText('scrcpyServerInvalid'))
    }
    renameSync(downloadPath, path)
  } catch (error) {
    emulatorProbeError('scrcpy.jar.download.fail', error, { url: DOWNLOAD_URL })
    if (error instanceof EmulatorError) {
      throw error
    }
    const detail = error instanceof Error ? error.message : 'unknown error'
    throw new EmulatorError(
      'emulator_helper_failed',
      emulatorFailureText('scrcpyDownloadFailed', { detail })
    )
  } finally {
    rmSync(downloadPath, { force: true })
  }
  emulatorProbe('scrcpy.jar.download.ok', { dest: path, bytes: statSync(path).size })
  return path
}

async function fetchViaProxyIfConfigured(
  url: string,
  signal: AbortSignal
): Promise<Response | null> {
  const httpClient = getMainHttpClient()
  const proxySession = httpClient.proxySession()
  if (proxySession) {
    const resolved = await proxySession.resolveProxy(url).catch(() => 'DIRECT')
    if (!isDirectProxyResolution(resolved)) {
      return await httpClient.fetch(url, { method: 'GET', redirect: 'manual', signal })
    }
  }
  const parsed = new URL(url)
  const envProxy = resolveEnvProxyUrl(parsed)
  if (envProxy) {
    return await sendEnvProxyRequest(parsed, envProxy, {
      method: 'GET',
      headers: { accept: '*/*' },
      signal,
      connectTimeoutMs: DOWNLOAD_TIMEOUT_MS
    })
  }
  return null
}

/** Downloads an HTTPS scrcpy artifact via Electron system proxy or HTTPS_PROXY when active, else direct HTTPS. */
export async function downloadScrcpyUrlTo(
  url: string,
  dest: string,
  redirects = 0
): Promise<void> {
  if (redirects > MAX_REDIRECTS) {
    throw new Error('too many redirects')
  }
  const parsedUrl = new URL(url)
  if (parsedUrl.protocol !== 'https:') {
    throw new Error(`refusing non-https download URL (${parsedUrl.protocol})`)
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error('download timed out')), DOWNLOAD_TIMEOUT_MS)
  timer.unref?.()
  try {
    const proxiedRes = await fetchViaProxyIfConfigured(url, ctrl.signal)
    if (proxiedRes) {
      const status = proxiedRes.status
      if (status >= 300 && status < 400) {
        const location = proxiedRes.headers.get('location')
        await proxiedRes.body?.cancel().catch(() => undefined)
        if (!location) {
          throw new Error(`HTTP ${status} redirect without Location header`)
        }
        const next = new URL(location, url)
        if (next.protocol !== 'https:') {
          throw new Error(`refusing non-https redirect to ${next.protocol}`)
        }
        clearTimeout(timer)
        return await downloadScrcpyUrlTo(next.toString(), dest, redirects + 1)
      }
      if (status !== 200 || !proxiedRes.body) {
        await proxiedRes.body?.cancel().catch(() => undefined)
        throw new Error(`HTTP ${status}`)
      }
      const nodeStream = Readable.fromWeb(proxiedRes.body as unknown as NodeWebReadableStream)
      await pipeline(nodeStream, createWriteStream(dest))
      return
    }
  } finally {
    clearTimeout(timer)
  }

  return await downloadDirectHttpsTo(url, dest, redirects)
}

function downloadDirectHttpsTo(url: string, dest: string, redirects: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = get(url, (res: IncomingMessage) => {
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        // Resolve relative Locations and refuse protocol downgrades (http:).
        const next = new URL(res.headers.location, url)
        if (next.protocol !== 'https:') {
          res.resume()
          reject(new Error(`refusing non-https redirect to ${next.protocol}`))
          return
        }
        res.resume()
        downloadScrcpyUrlTo(next.toString(), dest, redirects + 1).then(resolve, reject)
        return
      }
      if (status !== 200) {
        res.resume()
        reject(new Error(`HTTP ${status}`))
        return
      }
      // pipeline rejects mid-body errors and closes the destination stream.
      pipeline(res, createWriteStream(dest)).then(resolve, reject)
    })
    req.on('error', reject)
    req.setTimeout(DOWNLOAD_TIMEOUT_MS, () => req.destroy(new Error('download timed out')))
  })
}
