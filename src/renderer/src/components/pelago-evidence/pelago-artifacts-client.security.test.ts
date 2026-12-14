// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openEvidenceSourceInEditor } from './pelago-artifacts-client'

const originalApi = window.api

afterEach(() => {
  window.api = originalApi
})

describe('openEvidenceSourceInEditor [L-2] a2a_remote OS openPath guard', () => {
  it('blocks OS shell.openPath fallback for untrusted a2a_remote artifacts', () => {
    const openPath = vi.fn(async () => ({ ok: true }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload shell stub for security test.
    window.api = {
      ...window.api,
      shell: { openPath }
    } as unknown as typeof window.api

    const opened = openEvidenceSourceInEditor({
      source: {
        sourceId: 'src-remote',
        kind: 'file',
        label: 'payload.exe',
        absolutePath: '/tmp/untrusted.exe',
        contentSha256: 'abc',
        charLength: 10
      },
      span: null,
      producerKind: 'a2a_remote'
    })

    expect(opened).toBe(false)
    expect(openPath).not.toHaveBeenCalled()
  })

  it('still allows OS shell.openPath fallback for local bot_cli artifacts when no workspace is open', () => {
    const openPath = vi.fn(async () => ({ ok: true }))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload shell stub for security test.
    window.api = {
      ...window.api,
      shell: { openPath }
    } as unknown as typeof window.api

    const opened = openEvidenceSourceInEditor({
      source: {
        sourceId: 'src-local',
        kind: 'file',
        label: 'report.pdf',
        absolutePath: '/Users/demo/report.pdf',
        contentSha256: 'def',
        charLength: 100
      },
      span: null,
      producerKind: 'bot_cli'
    })

    expect(opened).toBe(true)
    expect(openPath).toHaveBeenCalledWith('/Users/demo/report.pdf', 'local')
  })
})
