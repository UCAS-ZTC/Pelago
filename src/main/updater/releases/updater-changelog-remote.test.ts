// Regression tests for D102 and D127:
// - D102: Default remote changelog fetches go through getMainHttpClient().fetch (honoring proxy/cert
//   settings) instead of bare globalThis.fetch.
// - D127: Multi-version remote updates compute accurate releasesBehind from GitHub releases instead
//   of always returning null.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  mainHttpFetch: vi.fn()
}))

vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({
    fetch: (...args: unknown[]) => mocks.mainHttpFetch(...args)
  })
}))

import { fetchChangelog } from './updater-changelog'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('fetchChangelog uses getMainHttpClient().fetch and computes releasesBehind on remote releases (D102/D127)', () => {
  it('routes default remote fetches through getMainHttpClient().fetch and calculates releasesBehind across multiple remote releases', async () => {
    const globalFetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(
      new Error('globalThis.fetch must not be called when getMainHttpClient is available')
    )
    try {
      mocks.mainHttpFetch.mockImplementation(async (url: string) => {
        if (url.includes('/releases/tags/v9.9.9')) {
          return new Response(
            JSON.stringify({
              name: 'Pelago v9.9.9',
              body: '## Highlights\n- Major stability improvements and new routing tools.',
              html_url: 'https://github.com/UCAS-ZTC/Pelago/releases/tag/v9.9.9'
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.includes('/releases?')) {
          return new Response(
            JSON.stringify([
              {
                tag_name: 'v9.9.9',
                name: 'Pelago v9.9.9',
                body: '## Highlights\n- Major stability improvements and new routing tools.',
                html_url: 'https://github.com/UCAS-ZTC/Pelago/releases/tag/v9.9.9',
                draft: false,
                prerelease: false
              },
              { tag_name: 'v9.9.8', draft: false, prerelease: false },
              { tag_name: 'v9.9.7', draft: false, prerelease: false },
              { tag_name: 'v0.1.24', draft: false, prerelease: false }
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('Not Found', { status: 404 })
      })

      const result = await fetchChangelog('9.9.9', '0.1.24')
      expect(globalFetchSpy).not.toHaveBeenCalled()
      expect(mocks.mainHttpFetch).toHaveBeenCalled()
      expect(result).not.toBeNull()
      expect(result?.release.title).toBe('Pelago v9.9.9')
      expect(result?.releasesBehind).toBe(3)
    } finally {
      globalFetchSpy.mockRestore()
    }
  })
})
