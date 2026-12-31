// Downloads a remote rich document to an isolated temp file for local parsing, then deletes it immediately.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DirectWorkspaceBridge } from './direct-workspace-bridge'

export async function withTempRemoteDocumentFile<T>(
  bridge: DirectWorkspaceBridge,
  rawPath: string,
  maxBytes: number,
  signal: AbortSignal | undefined,
  fn: (localTempPath: string, displayPath: string) => Promise<T>
): Promise<T> {
  const { buffer, displayPath } = await bridge.readBinaryFile(rawPath, { maxBytes, signal })
  const dir = await mkdtemp(join(tmpdir(), 'pelago-remote-doc-'))
  const safeBase = (displayPath.split('/').pop() ?? 'document').replace(/[^A-Za-z0-9._-]/g, '_')
  const tempPath = join(dir, safeBase || 'document')
  try {
    await writeFile(tempPath, buffer, { mode: 0o600 })
    return await fn(tempPath, displayPath)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
