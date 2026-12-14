import { describe, expect, it, vi } from 'vitest'
import {
  ANDROID_RELEASE_TAG_PREFIX,
  findNewestInstallableRelease
} from './github-release-update-source'

describe('github-release-update-source', () => {
  it('queries UCAS-ZTC/Pelago GitHub releases API instead of stablyai/orca', async () => {
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('/git/matching-refs/tags/')) {
        return new Response(
          JSON.stringify([{ ref: `refs/tags/${ANDROID_RELEASE_TAG_PREFIX}0.2.0` }]),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          draft: false,
          html_url: 'https://github.com/UCAS-ZTC/Pelago/releases/tag/android-v0.2.0',
          assets: [
            {
              name: 'pelago-0.2.0.apk',
              browser_download_url:
                'https://github.com/UCAS-ZTC/Pelago/releases/download/android-v0.2.0/pelago-0.2.0.apk'
            }
          ]
        }),
        { status: 200 }
      )
    })

    const release = await findNewestInstallableRelease(
      fetchMock as typeof fetch,
      ANDROID_RELEASE_TAG_PREFIX,
      new AbortController().signal
    )

    expect(release).toEqual({
      version: '0.2.0',
      pageUrl: 'https://github.com/UCAS-ZTC/Pelago/releases/tag/android-v0.2.0',
      apkUrl: 'https://github.com/UCAS-ZTC/Pelago/releases/download/android-v0.2.0/pelago-0.2.0.apk'
    })
    expect(requestedUrls).toEqual([
      'https://api.github.com/repos/UCAS-ZTC/Pelago/git/matching-refs/tags/android-v',
      'https://api.github.com/repos/UCAS-ZTC/Pelago/releases/tags/android-v0.2.0'
    ])
    for (const url of requestedUrls) {
      expect(url).not.toContain('stablyai')
    }
  })
})
