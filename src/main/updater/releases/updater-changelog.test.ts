// Unit tests for local + bounded remote GitHub Release updater changelog resolution.
import { describe, expect, it, vi } from 'vitest'
import { PELAGO_RELEASE_NOTES } from '../../../shared/ztc-bots/pelago-release-notes'
import { fetchChangelog, summarizeRemoteReleaseBody } from './updater-changelog'

describe('updater-changelog', () => {
  it('resolves bundled Pelago release notes locally without network calls', async () => {
    const newest = PELAGO_RELEASE_NOTES[0]!
    const older = PELAGO_RELEASE_NOTES[1]!
    const fetchMock = vi.fn()
    const res = await fetchChangelog(newest.version, older.version, {
      fetchImpl: fetchMock as unknown as typeof fetch
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(res?.release?.title).toBe(newest.titleEn)
    expect(res?.release?.chinese).toEqual({
      'zh-Hans': { title: newest.titleZh, description: newest.descriptionZh },
      'zh-Hant': { title: newest.titleZhHant, description: newest.descriptionZhHant }
    })
    expect(res?.releasesBehind).toBe(1)
  })

  it('fetches and sanitizes remote UCAS-ZTC/Pelago release notes for future versions', async () => {
    const body = [
      '## Highlights',
      '![badge](https://img.shields.io/badge/ok-green)',
      '- **Office Rich Viewer**: Read [DOCX & XLSX](https://example.com) inline without <script>alert(1)</script> raw errors.',
      '- **SOP Resume**: Continue from failed node cleanly.',
      '```bash',
      'echo hidden code block',
      '```'
    ].join('\n')
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            name: 'Pelago v9.9.9 — Future Release',
            body,
            html_url: 'https://evil.example.com/phish'
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
    )
    const res = await fetchChangelog('v9.9.9', '0.1.12', {
      fetchImpl: fetchMock as unknown as typeof fetch
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(res?.release?.title).toBe('Pelago v9.9.9 — Future Release')
    expect(res?.release?.description).toContain('Office Rich Viewer')
    expect(res?.release?.description).toContain('SOP Resume')
    expect(res?.release?.description).not.toContain('<script>')
    expect(res?.release?.description).not.toContain('hidden code block')
    // Untrusted html_url must be ignored in favor of the canonical UCAS-ZTC/Pelago tag URL.
    expect(res?.release?.releaseNotesUrl).toBe(
      'https://github.com/UCAS-ZTC/Pelago/releases/tag/v9.9.9'
    )
  })

  it('rejects malformed versions, oversized responses, and network errors cleanly', async () => {
    const fetchMock = vi.fn()
    expect(
      await fetchChangelog('../etc/passwd', '0.1.12', {
        fetchImpl: fetchMock as unknown as typeof fetch
      })
    ).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()

    const hugeFetch = vi.fn(
      async () =>
        new Response('x'.repeat(70 * 1024), {
          status: 200,
          headers: { 'content-length': String(70 * 1024) }
        })
    )
    expect(
      await fetchChangelog('9.9.8', '0.1.12', {
        fetchImpl: hugeFetch as unknown as typeof fetch
      })
    ).toBeNull()

    const failingFetch = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(
      await fetchChangelog('9.9.7', '0.1.12', {
        fetchImpl: failingFetch as unknown as typeof fetch
      })
    ).toBeNull()
  })

  it('strips markdown formatting in summarizeRemoteReleaseBody', () => {
    const summary = summarizeRemoteReleaseBody('> [!NOTE]\n> - **Fast** [Link](https://a.b)')
    expect(summary).toBe('• Fast Link')
  })

  it('defends against ReDoS markdown payloads and path-traversal html_url values', async () => {
    const start = Date.now()
    const pathological = `- Clean bullet\n- ${'['.repeat(60_000)}`
    const summary = summarizeRemoteReleaseBody(pathological)
    expect(Date.now() - start).toBeLessThan(250)
    expect(summary).toContain('Clean bullet')
    expect(summary.length).toBeLessThanOrEqual(401)

    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            name: 'Pelago v9.9.6',
            body: '- Hardened release',
            html_url: 'https://github.com/UCAS-ZTC/Pelago/releases/tag/../../evil/repo'
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
    )
    const res = await fetchChangelog('9.9.6', '0.1.12', {
      fetchImpl: fetchMock as unknown as typeof fetch
    })
    expect(res?.release?.releaseNotesUrl).toBe(
      'https://github.com/UCAS-ZTC/Pelago/releases/tag/v9.9.6'
    )
  })
})
