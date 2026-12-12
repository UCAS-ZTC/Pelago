// Orca's own Claude Code follows the user's Claude update channel; chats prefer the user's own install.

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { withoutByteOrderMark } from '../../../shared/text/byte-order-mark'
import { hasForbiddenJsonKey } from '../../../shared/ztc-bots/pelago-company-snapshot-json-guard'
import { getMainHttpClient } from '../../network/http-client'
import type { ManagedRuntime, ManagedRuntimePin } from '../../node-runtime/managed-runtime-release'
import { followLatestRelease } from '../../node-runtime/managed-runtime-latest-release'
import { requireRuntimeAnswersVersion } from '../../node-runtime/managed-runtime-version-check'
import { isMuslHost } from '../../node-runtime/linux-libc-probe'
import { claudeManagedSettingsFile } from '../configuration/claude-managed-settings-file'

const RELEASES = 'https://downloads.claude.ai/claude-code-releases'
const CLAUDE_VERSION_RE = /^\d+\.\d+\.\d+$/
const MAX_VERSION_TEXT_BYTES = 64
const MAX_MANIFEST_JSON_BYTES = 256 * 1024

async function readBoundedResponseText(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers?.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error('Claude release lookup response exceeded byte limit')
  }
  const reader = response.body?.getReader()
  if (!reader) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new Error('Claude release lookup response exceeded byte limit')
    }
    return text
  }
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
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
        throw new Error('Claude release lookup response exceeded byte limit')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total).toString('utf8')
}

const manifestSchema = lazyZodSchema(() =>
  z.object({
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    platforms: z.record(
      z.string(),
      z.object({
        binary: z.string().regex(/^claude(\.exe)?$/),
        checksum: z.string().regex(/^[a-f0-9]{64}$/),
        size: z.number().int().positive()
      })
    )
  })
)

/** The release folder name this host downloads; null where Claude ships no native build. */
export function claudeManagedPlatform(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  musl: boolean = isMuslHost()
): string | null {
  if (arch !== 'x64' && arch !== 'arm64') {
    return null
  }
  if (platform === 'darwin' || platform === 'win32') {
    return `${platform}-${arch}`
  }
  return platform === 'linux' ? `linux-${arch}${musl ? '-musl' : ''}` : null
}

const channelSettingsSchema = lazyZodSchema(() =>
  z.object({
    autoUpdatesChannel: z.enum(['latest', 'stable']).optional()
  })
)

/** Claude's own `autoUpdatesChannel`; managed settings win over the user's, and Claude defaults to latest. */
export async function claudeUpdateChannel(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform
): Promise<'latest' | 'stable'> {
  const configDir = env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
  const files = [join(configDir, 'settings.json'), claudeManagedSettingsFile(env, platform)]
  const channels = await Promise.all(
    files.map(async (path) => {
      try {
        return channelSettingsSchema.safeParse(
          JSON.parse(withoutByteOrderMark(await readFile(path, 'utf8')))
        ).data?.autoUpdatesChannel
      } catch {
        return undefined
      }
    })
  )
  return channels.findLast((channel) => channel !== undefined) ?? 'latest'
}

async function fetchLatestPin(signal?: AbortSignal): Promise<ManagedRuntimePin | null> {
  const platform = claudeManagedPlatform()
  if (!platform) {
    return null
  }
  const { fetch } = getMainHttpClient()
  const versionResponse = await fetch(`${RELEASES}/${await claudeUpdateChannel()}`, {
    signal,
    redirect: 'error'
  })
  if (!versionResponse.ok) {
    await versionResponse.body?.cancel().catch(() => undefined)
    throw new Error(`Claude release lookup failed (${versionResponse.status})`)
  }
  const version = (await readBoundedResponseText(versionResponse, MAX_VERSION_TEXT_BYTES)).trim()
  if (!CLAUDE_VERSION_RE.test(version)) {
    throw new Error('Claude release lookup returned invalid version')
  }
  const manifestResponse = await fetch(`${RELEASES}/${encodeURIComponent(version)}/manifest.json`, {
    signal,
    redirect: 'error'
  })
  if (!manifestResponse.ok) {
    await manifestResponse.body?.cancel().catch(() => undefined)
    throw new Error(`Claude ${version} manifest lookup failed (${manifestResponse.status})`)
  }
  const rawManifest = JSON.parse(
    await readBoundedResponseText(manifestResponse, MAX_MANIFEST_JSON_BYTES)
  ) as unknown
  if (hasForbiddenJsonKey(rawManifest)) {
    throw new Error('Claude release manifest returned forbidden JSON keys')
  }
  const manifest = manifestSchema.parse(rawManifest)
  const build = manifest.platforms[platform]
  if (manifest.version !== version || !build) {
    return null
  }
  return {
    version,
    url: `${RELEASES}/${version}/${platform}/${build.binary}`,
    archiveSha256: build.checksum,
    archiveBytes: build.size,
    format: 'file',
    members: [{ path: build.binary, sha256: build.checksum, bytes: build.size }]
  }
}

async function validateClaudeRelease(
  folder: string,
  pin: ManagedRuntimePin,
  signal: AbortSignal
): Promise<void> {
  await requireRuntimeAnswersVersion(
    claudeManagedExecutable(folder),
    'Claude',
    pin.version,
    (answered) => answered.startsWith(pin.version),
    signal
  )
}

export const CLAUDE_MANAGED_RUNTIME: ManagedRuntime = {
  label: 'Claude',
  root: (dataDirectory) => join(dataDirectory, 'agent-runtimes', 'claude'),
  ...followLatestRelease(fetchLatestPin),
  validate: validateClaudeRelease
}

/** The executable inside a Claude release folder. */
export function claudeManagedExecutable(folder: string): string {
  return join(folder, process.platform === 'win32' ? 'claude.exe' : 'claude')
}
