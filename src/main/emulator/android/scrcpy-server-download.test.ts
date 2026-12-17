import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getMainHttpClient, setMainHttpClient } from '../../network/http-client'
import { downloadScrcpyUrlTo } from './scrcpy-server-download'

const tempDirs: string[] = []
const originalHttpClient = getMainHttpClient()

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-scrcpy-dl-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  setMainHttpClient(originalHttpClient)
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('scrcpy-server-download system proxy support', () => {
  it('routes download through Electron proxySession when system proxy is active and follows HTTPS redirects', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://objects.githubusercontent.com/scrcpy-server.jar' }
        })
      )
      .mockResolvedValueOnce(new Response('scrcpy-jar-payload', { status: 200 }))

    const resolveProxy = vi.fn().mockResolvedValue('PROXY 127.0.0.1:7890')
    setMainHttpClient({
      fetch: fetchMock,
      proxySession: () => ({ resolveProxy }) as never
    })

    const dest = join(makeTempDir(), 'scrcpy.jar')
    await downloadScrcpyUrlTo(
      'https://github.com/Genymobile/scrcpy/releases/download/v3.0/scrcpy-server-v3.0',
      dest
    )

    expect(resolveProxy).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(readFileSync(dest, 'utf8')).toBe('scrcpy-jar-payload')
  })

  it('rejects non-HTTPS redirect downgrades over proxy', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'http://insecure.example.com/scrcpy.jar' }
      })
    )
    setMainHttpClient({
      fetch: fetchMock,
      proxySession: () => ({ resolveProxy: vi.fn().mockResolvedValue('PROXY 127.0.0.1:7890') }) as never
    })

    const dest = join(makeTempDir(), 'scrcpy-bad.jar')
    await expect(
      downloadScrcpyUrlTo(
        'https://github.com/Genymobile/scrcpy/releases/download/v3.0/scrcpy-server-v3.0',
        dest
      )
    ).rejects.toThrow(/refusing non-https redirect/)
  })
})
